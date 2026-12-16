import {isDeepStrictEqual} from 'node:util';
import {TeachingError} from './domain.js';
import {makeSnapshot,ownClaim,type Db} from './store.js';

// Changes are limited to material the submission workflow already includes.
const comparableSections = [
  'assignment', 'project', 'requirement', 'tasks', 'cases', 'documents', 'items', 'links', 'chains', 'evidence',
] as const;
export type SubmissionChange = 'unsubmitted' | 'same' | 'changed' | 'unavailable';

export function compareSavedSnapshots(saved: unknown, current: unknown): SubmissionChange {
  function sections(value: unknown) {
    if (!value || typeof value !== 'object' || !('schema' in value) || value.schema !== 'teaching-submission-v2') return null;
    const snapshot = value as Record<string, unknown>;
    if (!comparableSections.every(name => Object.hasOwn(snapshot, name))) return null;
    return comparableSections.map(name => snapshot[name]);
  }

  const before = sections(saved);
  // Match the JSON representation stored in PostgreSQL, including Date values.
  const after = sections(JSON.parse(JSON.stringify(current ?? null)));
  if (!before || !after) return 'unavailable';
  return isDeepStrictEqual(before, after) ? 'same' : 'changed';
}

export async function classroomStatus(db: Db, userId: string, projectId: string) {
  // Call inside the same teaching transaction used by submission and membership routes.
  const {rows:[project]} = await db.query(`SELECT p.id, (
    SELECT c.id FROM teaching_claims c
    JOIN teaching_assignments a ON a.id=c.assignment_id
    JOIN teaching_members m ON m.class_id=a.class_id AND m.student_id=c.student_id AND m.active
    WHERE c.project_id=p.id AND c.student_id=p.owner_id
  ) AS claim_id FROM projects p WHERE p.id=$1 AND p.owner_id=$2`, [projectId,userId]);
  if (!project) throw new TeachingError('not_found',404);
  if (!project.claim_id) return null;
  const claim = await ownClaim(db,userId,project.claim_id,true);
  const {rows:[classroom]} = await db.query('SELECT name FROM teaching_classes WHERE id=$1',[claim.class_id]);
  const {rows:[last]} = await db.query(`SELECT number, created_at, snapshot, requirement_version_id
    FROM teaching_submissions WHERE claim_id=$1 ORDER BY number DESC LIMIT 1`, [claim.id]);
  let change: SubmissionChange = 'unsubmitted';
  if (last) {
    try {
      change = compareSavedSnapshots(last.snapshot,(await makeSnapshot(db,claim)).snapshot);
    } catch (error) {
      if (!(error instanceof TeachingError)) throw error;
      if (error.code === 'confirmed_latest_requirement_required') {
        const {rows:[latest]} = await db.query('SELECT id FROM requirement_versions WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[projectId]);
        change = latest && latest.id !== last.requirement_version_id ? 'changed' : 'unavailable';
      } else if (error.code === 'submission_snapshot_too_large') change = 'unavailable';
      else throw error;
    }
  }
  return {
    className:classroom.name, taskTitle:claim.title, suggestedDueAt:claim.suggested_due_at,
    state:claim.state, change,
    lastSubmission:last ? {number:last.number,submittedAt:last.created_at} : null,
  };
}
