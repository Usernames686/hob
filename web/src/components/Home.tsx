// 桌面首页：居中主助手、问候、输入框，有待处理事项时在下方展示微卡片。
import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../../../shared/i18n.ts";
import { isImagePath } from "../../../shared/media.ts";
import type { Approval, ApprovalOption } from "../../../shared/types.ts";
import { collectAwayDigest } from "../away-digest.ts";
import { fileIcon } from "../file-icons.ts";
import { homeGroups } from "../home.ts";
import { Icon } from "../icons.tsx";
import { localPath } from "../outbox.ts";
import { pastedFiles } from "../pasted-files.ts";
import { deriveHomeMood, typingLook, useIdleSleep, useTypingPulse } from "../pet/pet-mood.ts";
import { Avatar } from "../sprites.tsx";
import {
  answer,
  attachHome,
  jumpToApproval,
  openAssistantTopic,
  openFilePreview,
  openJob,
  openJobs,
  photoUrl,
  removeHomeAttachment,
  select,
  selectGroup,
  sendFromHome,
  useApp,
} from "../store.ts";
import { AwayDigest } from "./AwayDigest.tsx";
import { sendName } from "./Chat.tsx";

function greeting(hour = new Date().getHours()): string {
  if (hour < 6) return t("夜深了");
  if (hour < 11) return t("早上好");
  if (hour < 13) return t("中午好");
  if (hour < 18) return t("下午好");
  return t("晚上好");
}

/** 只有简单的单轮选择题适合在首页直接确认；多题表单和登录卡仍进对话处理。 */
export function canQuickAnswer(ap: Approval): boolean {
  return ap.status === "pending" && !ap.questions?.length && !ap.login && ap.options.length > 0 && ap.options.length <= 3;
}

export function Home() {
  const s = useApp();
  const [text, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const [answering, setAnswering] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const primary = s.assistants.find((a) => a.primary) ?? s.assistants[0];
  const g = homeGroups(s);
  const awayItems = collectAwayDigest(s, s.awayDismissedAt);
  const waiting = g.asks.length;
  const summary = [waiting ? t("{n} 件等你确认", { n: waiting }) : "", g.live.length ? t("{n} 件进行中", { n: g.live.length }) : ""].filter(Boolean).join(" · ") || t("现在没有要你处理的事");
  const hasPayload = Boolean(text.trim() || s.homeAttachments.length);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    };
    resize();
    if (typeof ResizeObserver === "undefined") return;
    let lastWidth = el.clientWidth;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(resize);
      }
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [text]);

  const ask = () => {
    if (!hasPayload || !primary) return;
    const body = text.trim();
    setDraft("");
    void sendFromHome(body);
  };

  const onPaste = (event: React.ClipboardEvent) => {
    const files = pastedFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    attachHome(files);
  };

  const onPickFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length) attachHome(files);
  };

  const quickAnswer = async (ap: Approval, key: ApprovalOption["key"]) => {
    if (answering) return;
    setAnswering(`${ap.id}:${key}`);
    try {
      await answer(ap.id, { key });
    } finally {
      setAnswering((curr) => (curr === `${ap.id}:${key}` ? null : curr));
    }
  };

  const liveCards = g.live.slice(0, 4);
  const askCards = g.asks.slice(0, 2);
  const hiddenCount = (g.asks.length - askCards.length) + (g.live.length - liveCards.length);

  const hour = new Date().getHours();
  const isLateNight = hour < 6;
  const typing = useTypingPulse(text);
  const watchingInput = focused || typing;
  const idleAsleep = useIdleSleep(!watchingInput && waiting === 0 && g.live.length === 0, isLateNight ? 20000 : 60000, isLateNight);
  const heroState = deriveHomeMood({ waitingCount: waiting, liveCount: g.live.length, typing: watchingInput, idleAsleep });
  const taEl = ta.current;
  const taStyle = taEl && typeof getComputedStyle === "function" ? getComputedStyle(taEl) : null;
  const taFont = taStyle ? `${taStyle.fontWeight} ${taStyle.fontSize} ${taStyle.fontFamily}` : undefined;
  const taWidth = taEl ? Math.max(180, taEl.clientWidth - (parseFloat(taStyle?.paddingLeft || "0") + parseFloat(taStyle?.paddingRight || "0"))) : 480;
  const heroFocusLook = watchingInput ? typingLook(text, caret, taWidth, taFont) : undefined;

  return (
    <main className="home">
      <div className="home-in">
        {primary ? (
          <Avatar
            sprite={primary.sprite}
            prop={primary.prop}
            size={112}
            free
            live
            interactive
            follow
            ambient
            petState={heroState}
            focusLook={heroFocusLook}
            glow={watchingInput || waiting > 0 || g.live.length > 0}
          />
        ) : null}
        <h1>{greeting(hour)}</h1>
        <p className="home-sum">
          <span className="home-sum-pill">
            <span className={`home-sum-dot${waiting > 0 ? " ask" : g.live.length > 0 ? " live" : ""}`} aria-hidden="true" />
            {summary}
          </span>
        </p>
        <div className="comp home-ask" onPaste={onPaste}>
          {s.homeAttachments.length ? (
            <div className="comp-files">
              {s.homeAttachments.map((att) => {
                const path = att.path ?? localPath(att);
                const stateCls = att.status === "uploading" ? " uploading" : att.status === "failed" ? " failed" : "";
                return isImagePath(att.name) ? (
                  <span className={`comp-thumb${stateCls}`} key={att.id}>
                    <img
                      src={photoUrl(path)}
                      alt={att.name}
                      role="button"
                      tabIndex={0}
                      title={t("查看")}
                      onClick={() => openFilePreview(path, att.name)}
                      onKeyDown={(e) => { if (e.key === "Enter") openFilePreview(path, att.name); }}
                    />
                    {att.status === "uploading" ? <span className="att-spin"><Icon name="spin" size={18} w={2.2} className="spin" /></span> : null}
                    {att.status === "failed" ? <span className="att-bad">!</span> : null}
                    <button type="button" onClick={() => removeHomeAttachment(att.id)} title={t("移除")} aria-label={t("移除")}>
                      <Icon name="close" size={11} w={2.2} />
                    </button>
                  </span>
                ) : (
                  <span className={`filechip${stateCls}`} key={att.id}>
                    <span className="fi">
                      {att.status === "uploading" ? <Icon name="spin" size={16} w={2.2} className="spin" /> : <Icon name={fileIcon(att.name)} size={16} />}
                    </span>
                    <span className="fn">{att.name}</span>
                    <button type="button" onClick={() => removeHomeAttachment(att.id)} title={t("移除")} aria-label={t("移除")}>
                      <Icon name="close" size={12} />
                    </button>
                  </span>
                );
              })}
            </div>
          ) : null}
          <div className="comp-main">
            <button
              type="button"
              className="pl"
              title={t("加文件（也可粘贴截图）")}
              aria-label={t("加文件（也可粘贴截图）")}
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="plus" size={19} />
            </button>
            <input ref={fileInput} type="file" multiple hidden onChange={onPickFiles} />
            <textarea
              ref={ta}
              className="ta"
              rows={1}
              value={text}
              placeholder={t("有事跟{assistant}说，它来安排", { assistant: sendName(primary?.name ?? "Hob") })}
              onFocus={(e) => {
                setFocused(true);
                setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
              }}
              onBlur={() => setFocused(false)}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onCompositionUpdate={(e) => setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onChange={(e) => {
                setDraft(e.target.value);
                setCaret(e.currentTarget.selectionStart ?? e.target.value.length);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  ask();
                }
              }}
            />
            <button type="button" className={`sendbtn${hasPayload ? " ready" : ""}`} title={t("发送")} aria-label={t("发送")} disabled={!hasPayload} onClick={ask}>
              <Icon name="send" size={17} />
            </button>
          </div>
        </div>
        {(askCards.length || liveCards.length || awayItems.length) ? (
          <div className="home-deck">
            {askCards.length ? (
              <section className="home-sec">
                <div className="home-sec-head ask">
                  <span>{t("等你确认")}</span>
                  {hiddenCount > 0 && !liveCards.length ? (
                    <button type="button" className="home-sec-more" onClick={() => openJobs()}>
                      <span>{t("查看全部任务")}</span>
                      <Icon name="chev" size={12} />
                    </button>
                  ) : null}
                </div>
                <div className="home-cards">
                  {askCards.map((ap) => {
                    const owner = s.assistants.find((a) => a.id === ap.assistantId);
                    if (!canQuickAnswer(ap)) {
                      return (
                        <button
                          key={ap.id}
                          type="button"
                          className="home-card ask"
                          onClick={() => void jumpToApproval(ap.id)}
                        >
                          {owner ? <Avatar sprite={owner.sprite} prop={owner.prop} size={30} mark="ask" /> : null}
                          <span className="home-card-body">
                            <strong>{ap.title}</strong>
                            <small>{owner?.name ?? ap.assistantId}</small>
                          </span>
                          <span className="home-card-tag ask">{t("等你确认")}</span>
                        </button>
                      );
                    }
                    return (
                      <div key={ap.id} className="home-card ask inline-ask">
                        <button type="button" className="home-card-main" onClick={() => void jumpToApproval(ap.id)}>
                          {owner ? <Avatar sprite={owner.sprite} prop={owner.prop} size={30} mark="ask" /> : null}
                          <span className="home-card-body">
                            <strong>{ap.title}</strong>
                            <small>{ap.detail?.trim() || owner?.name || ap.assistantId}</small>
                          </span>
                          <span className="home-card-tag ask">{t("等你确认")}</span>
                        </button>
                        <div className="home-card-opts">
                          {ap.options.map((opt) => {
                            const busyHere = answering === `${ap.id}:${opt.key}`;
                            const isRec = ap.recommended === opt.key;
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                className={`home-opt${isRec ? " rec" : ""}`}
                                disabled={Boolean(answering)}
                                onClick={() => void quickAnswer(ap, opt.key)}
                              >
                                {busyHere ? <Icon name="spin" size={12} className="spin" /> : null}
                                <span>{opt.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
            <AwayDigest />
            {liveCards.length ? (
              <section className="home-sec">
                <div className="home-sec-head">
                  <span>{t("进行中")}</span>
                  {hiddenCount > 0 ? (
                    <button type="button" className="home-sec-more" onClick={() => openJobs()}>
                      <span>{t("查看全部任务")}</span>
                      <Icon name="chev" size={12} />
                    </button>
                  ) : null}
                </div>
                <div className="home-live">
                  {liveCards.map((job) => {
                    const owner = s.assistants.find((a) => a.id === job.assistantId);
                    return (
                      <button
                        key={job.id}
                        type="button"
                        className="home-live-chip"
                        onClick={() => {
                          if (job.groupId) void selectGroup(job.groupId, true, false, true);
                          else if (job.topicId) void openAssistantTopic(job.assistantId, job.topicId, true);
                          else if (owner) void select(owner.id);
                          openJob(job.id);
                        }}
                      >
                        {owner ? <Avatar sprite={owner.sprite} prop={owner.prop} size={24} /> : null}
                        <span className="home-live-txt">
                          <strong>{job.title}</strong>
                          <small>{owner?.name ?? job.assistantId}</small>
                        </span>
                        <Icon name="spin" size={13} className="spin" />
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </main>
  );
}
