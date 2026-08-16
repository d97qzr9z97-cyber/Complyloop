# Document Verdict Resolution

Document analysis records two levels of evidence:

- The artifact state is a conservative roll-up used for coverage and as a
  floor. A lexical cue miss must not become a confirmed gap.
- `per_control` states are more specific and are used when available for a
  control. The scorer combines the specific state with the artifact state by
  taking the better state, never allowing the specific result to lower the
  artifact floor.

This keeps the existing fail-closed rule across independent channels while
preventing unrelated criteria in one artifact from dragging every referenced
control down. Human provenance still outranks analyzed provenance when entries
are merged, and the document remains draft evidence until the pack and mapping
receive qualified compliance review.
