import { t } from "../../../shared/i18n.ts";
import { plainText } from "../../../shared/plain-text.ts";
import { collectAwayDigest, type AwayDigestItem } from "../away-digest.ts";
import {
  closePanelPages, dismissAwayDigest, openAssistantMain, openAssistantTopic, openGroupHome, openJob,
  shallow, useAppSelect, type State,
} from "../store.ts";
import { fmtList } from "../util.ts";

const pickDigest = (s: State) => ({
  assistants: s.assistants, assistantTopics: s.assistantTopics, groups: s.groups,
  jobs: s.jobs, delegations: s.delegations, awayDismissedAt: s.awayDismissedAt, tick: s.tick,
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
  const items = providedItems ?? collectAwayDigest(s, s.awayDismissedAt);
  if (!items.length) return null;
  const title = t("你离开时办完的事");
  return (
    <section className={`away-digest${compact ? " compact" : ""}`} aria-label={title}>
      <div className="home-sec-head">
        <span>{title}</span>
        <button type="button" className="home-sec-more" onClick={() => dismissAwayDigest()}>{t("知道了")}</button>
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
    </section>
  );
}
