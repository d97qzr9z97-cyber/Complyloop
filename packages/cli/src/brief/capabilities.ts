/** What this tool can do, as data — split by whether it needs a model.
 *
 * Content, not paint. `packages/cli/src/ui/` is the reserved visual surface;
 * this file holds what is said, that file holds how it looks. Keeping them
 * apart is also what lets a test assert the claims without rendering ANSI.
 *
 * THE POINT OF THE SPLIT. A first-time user's real question is "what do I get
 * before I commit to a 2.5 GB download?" — and the honest answer is "almost
 * everything". A scan alone evidences ~13% of SDAIA, but the questionnaire,
 * both scores, the gap plan, the report and document rejection all work with
 * no model and no network. Understating that to make the model look necessary
 * would be a sales tactic, not a description. */

export interface Capability {
  /** what the user gets */
  label: string;
  /** works with no model, no network, no download */
  dryScan: boolean;
  /** improved or unlocked by the optional local model */
  withModel: boolean;
}

export const CAPABILITIES: readonly Capability[] = [
  { label: "Find where your code uses AI (8 detectors)", dryScan: true, withModel: false },
  { label: "Find personal data flowing into it", dryScan: true, withModel: false },
  { label: "Find the compliance documents you already have", dryScan: true, withModel: false },
  { label: "Tell you which frameworks apply to you", dryScan: true, withModel: false },
  { label: "Ask ~9 questions about the evidence you hold", dryScan: true, withModel: false },
  { label: "Score what is evidenced beside what you claim", dryScan: true, withModel: false },
  { label: "Ranked gap plan and a full HTML report (EN + AR)", dryScan: true, withModel: false },
  { label: "Reject a document that misses its rubric", dryScan: true, withModel: true },
  { label: "Read a document closely against its rubric", dryScan: false, withModel: true },
  {
    label: "Run a conversational agent that clarifies findings and drafts missing docs",
    dryScan: false,
    withModel: true,
  },
];

/** The one-line honesty note that belongs beside the model column. It is the
 *  differentiator, not a caveat: a model verdict is capped at `partial` and
 *  cannot certify (see LOCAL_MODEL_MAX_STATE). Every competing tool in this
 *  space will cheerfully tell a client they pass. */
export const MODEL_CEILING_NOTE =
  'A model verdict is capped at "partial" — it can reject a document outright, but only a human can certify one.';

export const TRUST_NOTE =
  "Runs entirely on your machine. Your source code is never uploaded, and there is no telemetry.";
