import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../lib/admin-api';
import { previewPost } from '../../../../../lib/posts';

/**
 * POST /api/v1/admin/posts/preview — renders a body (Markdown, maybe with
 * front matter) without saving: HTML, mentions, cover and reading time.
 * "id" reuses that post's stored mentions. Owner only; 404 otherwise.
 */
export const POST: APIRoute = ({ request }) =>
  withAdmin(request, (body) => {
    const id = Number(body.id);
    return previewPost(body, Number.isSafeInteger(id) && id > 0 ? id : undefined);
  });
