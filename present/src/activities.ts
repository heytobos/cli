/** What the server tells about a deck's activities: phones what is open, the projector the results. */

/** An activity as a phone needs it: no more. */
export type PhoneActivity =
  | { id: string; kind: 'choice'; prompt: string; options: string[] }
  | {
      id: string;
      kind: 'text';
      prompt?: string;
      fields: { id: string; label: string; multiline?: boolean; max: number }[];
    };

export type PhoneState =
  { live: false } | { live: true; show: string; activity: PhoneActivity | null };

/** What the projector hears: the session, and every activity answered in it. */
export interface Results {
  show: string | null;
  joined: number;
  activities: Record<string, { answered: number; counts?: number[] }>;
}

/**
 * What the presenter's view hears of the session itself (the event `session`): which it is and
 * when it started, and the session before it while this one may continue that instead. Times are
 * the server's, in ms, with its clock as it sent them (`now`), to set against the window's own.
 */
export interface PresenterSession {
  show: string | null;
  started: number | null;
  previous: { started: number; answers: number } | null;
  now: number;
}
