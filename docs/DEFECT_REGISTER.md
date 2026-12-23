# Independent QA defect register

| ID | Severity and root cause | Observed failure | Resolution and regression |
| --- | --- | --- | --- |
| IQA-01 | P1 · Classification | A cancelled flight with a separate `Flight departure:` line still produced a preselected departure event. | Recognize flight, train and bus departure labels as details of the preceding booking. The cancellation applies to that booking. A holdout includes a cancelled train and separate active flight. The mobile browser stores the cancelled document with zero new events or tasks. |
| IQA-02 | P1 · Classification and automation | Completed notes could still be selected as high-confidence open work, including when a separate status said Completed. An already-submitted assignment also generated a reminder suggestion. | Suppress new actions on explicit completed or submitted academic records while keeping source information. The holdout preserves a separate open assignment. The browser verifies that saving completed notes creates no task. |
| IQA-03 | P2 · Classification | “I promised to return the projector by 2027-01-12” produced no action because the object was outside the recognized item list. | Offer an explicitly dated, first-person commitment for review. A separate dated poster fixture is detected and starts unselected. An undated generic statement does not produce a reminder. |

**Open P0/P1 defects from executed cases:** none observed after the fixes. Untested infrastructure and physical-device paths have no severity assignment because an actual failure has not been observed.

Two harness issues were corrected during the run. The first mobile probe used the wrong label for **Task title**. The load script initially left its verification SQLite connection open during temporary-directory cleanup on Windows. Neither failure was attributed to the application.
