import type { SessionStep } from "../api/types";

const FLOW = ["start", "step", "log", "handoff", "end"] as const;
const FLOW_LABEL = { start: "开始", step: "步骤", log: "记录", handoff: "换马", end: "结束" };

type Props = {
  hasTurns: boolean;
  hasSteps: boolean;
  ended: boolean;
};

export function FlowStrip({ hasTurns, hasSteps, ended }: Props) {
  const active = ended ? "end" : hasSteps ? "step" : hasTurns ? "log" : "start";
  return (
    <div className="flow-strip" aria-label="会话流程">
      {FLOW.map((key) => (
        <span
          key={key}
          className={`flow-chip ${key === active ? "flow-chip--active" : key === "start" || (key === "step" && hasSteps) ? "flow-chip--done" : ""}`}
        >
          {FLOW_LABEL[key]}
        </span>
      ))}
    </div>
  );
}

type StepProps = { steps: SessionStep[] };

export function StepsTimeline({ steps }: StepProps) {
  if (!steps.length) {
    return <p className="muted">还没有上报执行步骤。</p>;
  }
  return (
    <ol className="steps-timeline">
      {steps.map((step) => (
        <li key={step.step_id} className={`steps-item steps-item--${step.status}`}>
          <span className="steps-dot" aria-hidden />
          <div>
            <div className="steps-title">{step.title}</div>
            <div className="steps-meta">
              <span className="steps-status">{{ running: "进行中", done: "已完成", pending: "待开始", failed: "失败" }[step.status] ?? step.status}</span>
              {step.progress != null && <span>{Math.round(step.progress * 100)}%</span>}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
