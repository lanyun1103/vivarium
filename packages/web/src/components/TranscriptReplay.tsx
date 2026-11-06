import type { TranscriptTurn } from "../api/types";

type Props = { turns: TranscriptTurn[] };

export function TranscriptReplay({ turns }: Props) {
  if (!turns.length) {
    return <p className="muted">这个会话还没有上报对话记录。</p>;
  }

  return (
    <div className="transcript" role="log" aria-label="会话回放">
      {turns.map((turn, i) => (
        <article key={`${turn.at}-${i}`} className={`bubble bubble--${turn.role}`}>
          <header className="bubble__head">
            <span className="bubble__role">{{ user: "你", assistant: "助手", system: "系统", tool: "工具" }[turn.role] ?? turn.role}</span>
            <time className="bubble__time" dateTime={turn.at}>
              {Number.isFinite(Date.parse(turn.at)) ? new Date(turn.at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : turn.at}
            </time>
          </header>
          <p className="bubble__body">{turn.content}</p>
        </article>
      ))}
    </div>
  );
}
