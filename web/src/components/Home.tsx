import { useRef, useState } from "react";
import { t } from "../../../shared/i18n.ts";
import type { Approval } from "../../../shared/types.ts";
import { homeGroups } from "../home.ts";
import { Icon } from "../icons.tsx";
import { pastedFiles } from "../pasted-files.ts";
import { deriveHomeMood, typingLook, useIdleSleep } from "../pet/pet-mood.ts";
import { Avatar } from "../sprites.tsx";
import { answer, attachHome, jumpToApproval, removeHomeAttachment, sendFromHome, setAssistantCreateOpen, useApp } from "../store.ts";
import { AwayDigest } from "./AwayDigest.tsx";
import { ComposerAttachments, sendName } from "./Chat.tsx";

export function canQuickAnswer(approval: Approval): boolean {
  return approval.status === "pending" && !approval.questions?.length && !approval.login
    && approval.options.length > 0 && approval.options.length <= 3;
}

function greeting(hour = new Date().getHours()): string {
  if (hour < 6) return t("夜深了");
  if (hour < 11) return t("早上好");
  if (hour < 13) return t("中午好");
  if (hour < 18) return t("下午好");
  return t("晚上好");
}

export function Home() {
  const s = useApp();
  const [text, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const primary = s.assistants.find((a) => a.primary) ?? s.assistants[0];
  const g = homeGroups(s);
  const waiting = g.asks.length;
  const summary = [waiting ? t("{n} 件等你确认", { n: waiting }) : "", g.live.length ? t("{n} 件进行中", { n: g.live.length }) : ""].filter(Boolean).join(" · ") || t("现在没有要你处理的事");
  const canSend = Boolean(primary && (text.trim() || s.homeAttachments.length));
  const idleAsleep = useIdleSleep(!focused && !waiting && !g.live.length);
  const mood = deriveHomeMood({ waitingCount: waiting, liveCount: g.live.length, typing: focused, idleAsleep });

  const ask = () => {
    if (!canSend) return;
    void sendFromHome(text);
    setDraft("");
  };

  return (
    <main className="home">
      <div className="home-in">
        {primary && <Avatar sprite={primary.sprite} prop={primary.prop} size={72} motion="home" live follow
          petState={mood} focusLook={focused ? typingLook(text, caret, textarea.current?.clientWidth) : undefined} />}
        <h1>{greeting()}</h1>
        <p className="home-sum">{summary}</p>
        <div className="comp home-ask" onPaste={(event) => {
          const files = pastedFiles(event.clipboardData);
          if (files.length) { event.preventDefault(); attachHome(files); }
        }}>
          <ComposerAttachments attachments={s.homeAttachments} onRemove={removeHomeAttachment} />
          <div className="comp-main">
            <button type="button" className="pl" title={t("加文件（也可粘贴截图）")} aria-label={t("加文件（也可粘贴截图）")}
              onClick={() => fileInput.current?.click()}><Icon name="plus" size={19} /></button>
            <input ref={fileInput} type="file" multiple hidden onChange={(event) => {
              const files = event.currentTarget.files;
              if (files?.length) attachHome(files);
              event.currentTarget.value = "";
            }} />
            <textarea
              ref={textarea}
              onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              className="ta"
              rows={1}
              value={text}
              placeholder={t("有事跟{assistant}说，它来安排", { assistant: sendName(primary?.name ?? "Hob") })}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  ask();
                }
              }}
            />
            <button className="sendbtn" title={t("发送")} disabled={!canSend} onClick={ask}>
              <Icon name="send" size={17} />
            </button>
          </div>
        </div>
        <button type="button" className="hob-btn" onClick={() => setAssistantCreateOpen(true)}>{t("新建助手")}</button>
        {waiting > 0 && <section className="home-sec" aria-label={t("等你确认")}>
          {g.asks.slice(0, 2).map((approval) => {
            const owner = s.assistants.find((assistant) => assistant.id === approval.assistantId);
            return <div key={approval.id} className="home-card ask inline-ask">
              <button type="button" className="home-card-main" onClick={() => void jumpToApproval(approval.id)}>
                {owner && <Avatar sprite={owner.sprite} prop={owner.prop} size={30} mark="ask" />}
                <span className="home-card-body"><strong>{approval.title}</strong><small>{approval.detail || owner?.name}</small></span>
              </button>
              {canQuickAnswer(approval) && <div className="home-card-opts">
                {approval.options.map((option) => (
                  <button type="button" key={option.key} className={`home-opt${approval.recommended === option.key ? " rec" : ""}`}
                    onClick={() => void answer(approval.id, { key: option.key })}>{option.label}</button>
                ))}
              </div>}
            </div>;
          })}
        </section>}
        <AwayDigest />
      </div>
    </main>
  );
}
