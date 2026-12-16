ALTER TABLE code_reviews DROP CONSTRAINT code_reviews_language_check,
  ADD CONSTRAINT code_reviews_language_check CHECK(language IN ('javascript','typescript','python','java','c','cpp','sql')),
  ADD COLUMN syntax_scope text CHECK(syntax_scope IN ('syntax_only','not_parsed'));
ALTER TABLE code_review_drafts DROP CONSTRAINT code_review_drafts_language_check,
  ADD CONSTRAINT code_review_drafts_language_check CHECK(language IN ('javascript','typescript','python','java','c','cpp','sql'));
ALTER TABLE teaching_feedback DROP CONSTRAINT teaching_feedback_generation_state_check,
  ADD CONSTRAINT teaching_feedback_generation_state_check CHECK(generation_state IN ('draft','generating','cancelled','failed_or_uncertain'));

