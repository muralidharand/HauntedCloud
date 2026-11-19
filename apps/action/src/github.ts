/** The GitHub client interface and its Octokit adapter. The only file that imports `@actions/github`. */
import { context, getOctokit } from '@actions/github';

export interface GithubComment {
  id: number;
  body: string;
  createdAt: string;
}

export interface GithubClient {
  /** One page (100 comments, 1-based) of the pull request's issue comments. */
  listComments(pr: number, page: number): Promise<GithubComment[]>;
  createComment(pr: number, body: string): Promise<{ id: number }>;
  updateComment(id: number, body: string): Promise<void>;
}

/** The pull request number of the current event, or null (push, schedule, workflow_dispatch). */
export function pullRequestNumber(): number | null {
  const n = context.payload.pull_request?.number ?? context.payload.issue?.number;
  return typeof n === 'number' ? n : null;
}

export function createOctokitClient(token: string): GithubClient {
  const octokit = getOctokit(token);
  const { owner, repo } = context.repo;
  return {
    async listComments(pr, page) {
      const res = await octokit.rest.issues.listComments({ owner, repo, issue_number: pr, per_page: 100, page });
      return res.data.map((c) => ({ id: c.id, body: c.body ?? '', createdAt: c.created_at }));
    },
    async createComment(pr, body) {
      const res = await octokit.rest.issues.createComment({ owner, repo, issue_number: pr, body });
      return { id: res.data.id };
    },
    async updateComment(id, body) {
      await octokit.rest.issues.updateComment({ owner, repo, comment_id: id, body });
    },
  };
}
