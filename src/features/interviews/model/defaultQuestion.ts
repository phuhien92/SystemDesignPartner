export type PracticeListStatus =
  | { status: "loading" }
  | { status: "ready"; unreadable: number }
  | { status: "error"; error: string };

export type QuestionBox = {
  question: string;
  generatedTitle?: string;
  showingSample: boolean;
};

// A loading or failed read is not an empty history, and interrupted drafts are not completed practices.
export function sampleForNewUser<T>(
  listState: PracticeListStatus,
  interviews: readonly unknown[],
  sample: T,
): T | undefined {
  return listState.status === "ready" && interviews.length === 0 ? sample : undefined;
}

// The dialog stays mounted across practices: once the first practice is saved, an untouched sample from the
// earlier open must clear so returning opens start empty, while text a person typed or generated is kept.
export function openQuestionBox(
  current: QuestionBox,
  defaultQuestion: { readonly title: string; readonly full: string } | undefined,
): QuestionBox {
  if (current.showingSample && !defaultQuestion) {
    return { question: "", generatedTitle: undefined, showingSample: false };
  }
  if (current.question === "" && defaultQuestion) {
    return { question: defaultQuestion.full, generatedTitle: defaultQuestion.title, showingSample: true };
  }
  return current;
}
