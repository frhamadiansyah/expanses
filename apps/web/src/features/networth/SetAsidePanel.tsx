import { formatMinor } from "@expanses/core";
import { useNavigate } from "@tanstack/react-router";
import { FundProgressRow } from "../funds/FundRows";
import { fundProgressWords } from "../funds/fund-words";
import { Money } from "../../ui";
import { InsetGroup, InsetRow, Panel } from "../../ui/native";
import { useSetAsideView } from "../goals/queries";
import { ShareBar, ShareLegend } from "./ShareBar";

const GOAL_COLOURS = [
  "bg-cyan-600",
  "bg-emerald-600",
  "bg-indigo-500",
  "bg-slate-400",
];

/** B3: in the account, set aside, free to spend, and which goals claim it. Nothing for an account with nothing promised. */
export function SetAsidePanel({ accountId }: { accountId: string }) {
  const view = useSetAsideView(accountId).data;
  const navigate = useNavigate();
  // An account whose funds hold nothing at the moment (one just set up, or just paid) still lists them.
  if (!view || (view.state === "none" && view.funds.length === 0)) return null;
  const { currency } = view;
  const segments = [
    ...view.goals.map((goal, index) => ({
      key: goal.goalId,
      label: goal.name,
      minor: goal.coveredMinor,
      className: GOAL_COLOURS[index % GOAL_COLOURS.length]!,
    })),
    ...view.funds
      .filter((fund) => fund.coveredMinor > 0)
      .map((fund) => ({
        key: `fund-${fund.key}`,
        label: fund.name,
        minor: fund.coveredMinor,
        className: "bg-amber-500",
      })),
    ...(view.shortMinor > 0
      ? [
          {
            key: "short",
            label: "Short",
            minor: view.shortMinor,
            className: "bg-rose-500",
          },
        ]
      : []),
  ];
  const total = Math.max(view.balanceMinor, view.setAsideMinor);
  return (
    <>
      <InsetGroup
        footer={
          view.state === "short" ? (
            <span className="text-[var(--ph-warn)]">
              More is promised than this account holds.{" "}
              {formatMinor(view.setAsideMinor, currency)} is set aside but only{" "}
              {formatMinor(Math.max(0, view.balanceMinor), currency)} is here.
              Move money back, or lower what is set aside.
            </span>
          ) : undefined
        }
      >
        <InsetRow
          title="Set aside"
          value={<Money minor={view.setAsideMinor} currency={currency} />}
          valueTone="ink"
          chevron={false}
        />
        <InsetRow
          title="Free to spend"
          value={<Money minor={view.freeMinor} currency={currency} />}
          valueTone={view.freeMinor < 0 ? "alarm" : "ink"}
          chevron={false}
        />
      </InsetGroup>
      <Panel className="space-y-2">
        <ShareBar segments={segments} totalMinor={total} />
        <ShareLegend
          segments={[
            ...segments,
            ...(view.freeMinor > 0
              ? [
                  {
                    key: "free",
                    label: "Free",
                    minor: view.freeMinor,
                    className: "bg-slate-100",
                  },
                ]
              : []),
          ]}
          totalMinor={total}
        />
      </Panel>
      {view.goals.length > 0 && (
        <InsetGroup header="Promised to">
          {view.goals.map((goal) => (
            <InsetRow
              key={goal.goalId}
              to="/goals"
              title={goal.name}
              subtitle={
                goal.shortMinor > 0 ? (
                  <span className="text-[var(--ph-warn)]">
                    Short by {formatMinor(goal.shortMinor, currency)}
                  </span>
                ) : (
                  "Covered"
                )
              }
              value={<Money minor={goal.promisedMinor} currency={currency} />}
              valueTone="ink"
            />
          ))}
        </InsetGroup>
      )}
      {/* Budgets' and bills' funds in one list (owner, 27 Nov 2026, mockup "Sinking funds"): each its bar — green what
          it holds, red what the account is missing — and "X of Y · paid in Month". */}
      {view.funds.length > 0 && (
        <InsetGroup header="Sinking funds">
          {view.funds.map((fund) => (
            <FundProgressRow
              key={fund.key}
              title={fund.name}
              words={fundProgressWords(
                fund.promisedMinor,
                fund.targetMinor,
                fund.dueMonth,
                currency,
              )}
              coveredMinor={fund.coveredMinor}
              shortMinor={fund.shortMinor}
              targetMinor={fund.targetMinor}
              testId={`fund-row-${fund.name}`}
              onClick={() =>
                fund.billId
                  ? void navigate({
                      to: "/bills/$billId",
                      params: { billId: fund.billId },
                    })
                  : void navigate({ to: "/budget", search: { tab: "plan" } })
              }
            />
          ))}
        </InsetGroup>
      )}
    </>
  );
}
