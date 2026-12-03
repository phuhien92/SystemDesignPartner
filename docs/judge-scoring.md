# How the judge scores an interview

When you end a practice, the app writes feedback: a **hire call** for your chosen level (no hire, lean no hire, lean hire or hire) with its confidence, a summary, an overall score, and what to keep doing and do differently.

## Inputs

The Judge model reads the whole interview: a transcript of everything said, the drawing timeline, and your board as a list of boxes and the arrows between them. It does not see a picture of the board, and your question text is left out.

## How the scores are made

The Judge model does not pick the scores.

1. It answers a fixed checklist of 40 yes/no checks (five per dimension), each with a quote from you or your board.
2. It does this three times independently.
3. A check counts when more than half of the runs that answered say yes. At least two runs must answer, or you are asked to try again.
4. The app turns the checks into 8 dimension scores from 1 to 5. A check reached only after an interviewer hint counts half.
5. The scores average into the overall score, and a written rule for your level gives the hire call.

Confidence is high when the three runs' own hire calls agree, medium when they differ by one step, and lower when they differ more or a run failed.

Each observation shows its quote, with a time when it comes from what was said or a recorded drawing event, or "Not seen". Typing and speaking count the same.

A last model call writes the summary and what to change. It cannot change a score.

## The 8 dimensions

| Dimension | What it evaluates |
|---|---|
| **Requirements & Scope** | Did you clarify requirements, estimates and what is out of scope? |
| **Problem Navigation** | Did you find the crux early and order your decisions well? |
| **High-Level Architecture** | Is the overall design sound, with clear components and data flow? |
| **Tradeoffs & Reasoning** | Did you compare options and justify your choices? |
| **Deep Dives** | Did you go deep where it mattered most? |
| **Scalability** | Did you address growth, redundancy, queues, caching and hot spots? |
| **Data & API Design** | Is the data model and API contract sound, with failure modes considered? |
| **Communication** | Did you explain your thinking clearly and wrap up end to end? |

## Plain recordings

Plain recordings (made with the record button outside a practice) keep a manual **Judge** button on their detail view, which writes an older report with strengths and improvements.
