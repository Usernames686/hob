import { useState } from "react";
import { t } from "../../../shared/i18n.ts";
import { plainText } from "../../../shared/plain-text.ts";
import { AWAY_DIGEST_LIMIT, awayDigestItems, type AwayDigestItem } from "../away-digest.ts";
import {
  closePanelPages, dismissAwayDigest, openAssistantMain, openAssistantTopic, openGroupHome, openJob,
  shallow, useAppSelect, type State,
} from "../store.ts";
import { fmtList } from "../util.ts";

const pickDigest = (s: State) => ({
  assistants: s.assistants, assistantTopics: s.assistantTopics, groups: s.groups,
  jobs: s.jobs, delegations: s.delegations, awayDismissedAt: s.awayDismissedAt, awayReceipts: s.awayReceipts, tick: s.tick,
});

function openItem(item: AwayDigestItem) {
  closePanelPages();
  if (item.groupId) void openGroupHome(item.groupId);
  else if (item.topicId) void openAssistantTopic(item.assistantId, item.topicId);
  else void openAssistantMain(item.assistantId);
  if (item.jobId) openJob(item.jobId);
}

export function AwayDigest({ compact = false, items: providedItems }: { compact?: boolean; items?: AwayDigestItem[] }) {
  const s = useAppSelect(pickDigest, shallow);
  const [limit, setLimit] = useState(AWAY_DIGEST_LIMIT);
  const all = providedItems ?? awayDigestItems(s, s.awayDismissedAt);
  if (!all.length) return null;
  const items = all.slice(0, limit);
  const issues = all.filter(row => row.status === "issue").length;
  const title = t("离开期间 · 共 {n} 条", { n: all.length }) + (issues ? " · " + t("{n} 条需跟进", { n: issues }) : "");
  return (
    <section className={`away-digest${compact ? " compact" : ""}`} aria-label={title}>
      <div className="home-sec-head">
        <span>{title}</span>
        <button type="button" className="home-sec-more" onClick={() => {
          dismissAwayDigest(items);
          setLimit(AWAY_DIGEST_LIMIT);
        }}>{t("知道了")}</button>
      </div>
      <div className="away-list">
        {items.map((item) => (
          <button key={item.id} type="button" className="away-row" onClick={() => openItem(item)}>
            <span className={`away-dot${item.status === "issue" ? " issue" : ""}`} aria-hidden="true" />
            <span className="away-body">
              <strong>{item.title}</strong>
              <small>{plainText(item.summary) || s.assistants.find((a) => a.id === item.assistantId)?.name || item.assistantId}</small>
            </span>
            <span className="away-tm">{fmtList(item.at)}</span>
          </button>
        ))}
      </div>
      {all.length > limit && <button type="button" className="home-sec-more away-more" onClick={() => setLimit(n => n + AWAY_DIGEST_LIMIT)}>
        {t("再显示 {n} 条", { n: Math.min(AWAY_DIGEST_LIMIT, all.length - limit) })}
      </button>}
    </section>
  );
}
