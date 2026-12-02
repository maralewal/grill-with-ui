// The shapes of state.json and events.jsonl once validated (see src/validate.ts).
export interface Message { who: "user" | "agent"; text: string; at?: string }
export interface Option { k: string; text?: string; ratings?: Record<string, string> }
export interface Rec { option?: string; options?: string[]; text?: string; why?: string }
export interface Answer { kind: "accept" | "option" | "text"; option?: string; options?: string[]; text?: string; why?: string }
export interface ExploreRow { option?: string; pros?: string[]; cons?: string[] }
export type Status = "open" | "answered" | "deferred" | "reopened";

export interface Question {
  id: string;
  round: number;
  title: string;
  status: Status;
  rec: Rec;
  body?: string;
  deps?: string[];
  options?: Option[];
  multi?: boolean;
  answer?: Answer;
  explore?: { at?: string; rows: ExploreRow[] };
  thread?: Message[];
  durable?: boolean;
  updated?: boolean;
  level?: string;
  levelReason?: string;
}

export interface Term { term: string; def?: string; avoid?: string[] }

export interface State {
  topic?: string;
  intent?: string;
  doc?: string;
  project?: string;
  created?: string;
  note?: string;
  agent?: { status?: "waiting" | "working"; since?: string; handled?: number };
  finished?: { doc?: string; visual?: string; at?: string };
  terms?: Term[];
  axes?: { key: string; name: string }[];
  questions: Question[];
  visual?: { kind?: string; version?: number; at?: string; note?: string; stale?: boolean; drawing?: { since?: string; seq?: number }; queued?: string[]; thread?: Message[] };
}

export interface SendEvent { type: "send"; seq: number; at: string; session: string; actions: unknown[] }
