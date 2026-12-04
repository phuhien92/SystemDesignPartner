export type SampleQuestion = {
  readonly title: string;
  readonly full: string;
};

// Matches the question all five reference interviews in tests/interviews/reference/ are scored against,
// so a new person's first feedback lands on a prompt the rubric check covers.
export const DEFAULT_QUESTION: SampleQuestion = {
  title: "Online store",
  full: "Design an online store that sells to ten million shoppers a day.",
};
