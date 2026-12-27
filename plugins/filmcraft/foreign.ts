import { fcpxml, otio } from "./interchange.ts";
import { premiere } from "./premiere.ts";
import { replace, requireValue, sourceBytes } from "./source.ts";
import { checkPlan, edits, unsafe, workspace, writable } from "./timeline.ts";

export async function openTimeline(
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
  seed: string,
) {
  const parse = /\.prproj$/i.test(name)
    ? premiere
    : /\.otio$/i.test(name)
      ? otio
      : fcpxml;
  const source = await sourceBytes(bytes, parse === premiere);
  const plan = checkPlan(parse(source.text));
  const initial = workspace(plan, seed);
  const editable = writable(plan);
  return {
    initial,
    editable,
    label: plan.label,
    async save(baseline: string, actual: string) {
      requireValue(editable, unsafe);
      const changes = edits(plan, baseline, actual);
      const text = replace(source.text, changes);
      // Re-resolve IDs and reapply all constraints to the candidate. A
      // source edit affecting two engine items must agree with both.
      const reopened = checkPlan(parse(text));
      requireValue(edits(reopened, actual, actual).length === 0, unsafe);
      const expected = workspace(reopened, seed);
      const replay = edits(plan, initial, expected);
      requireValue(replace(source.text, replay) === text, unsafe);
      return source.encode(text);
    },
  };
}
