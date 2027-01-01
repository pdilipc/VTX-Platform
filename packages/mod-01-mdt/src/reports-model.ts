/** Shape of the reports page. No imports with code, so the portal can use it. */
export const REPORT_PERIODS = { 1: "Last 24 hours", 7: "Last 7 days", 30: "Last 30 days" } as const;
export type ReportDays = keyof typeof REPORT_PERIODS;
/** `none`: why there is nothing to count. The page then says "No data yet" and gives the reason. */
export interface Report { id: string; title: string; who: string; body: string; stats: { label: string; value: string }[]; none: string | null; /** Not among the prototype's reports. */ added?: true }
export interface Reports { days: ReportDays; fromUtc: string; untilUtc: string; /** Alerts by UK time of day, in twelve blocks of two hours. */ byTime: number[]; reports: Report[] }
