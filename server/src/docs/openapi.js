export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Speaking+ API',
    version: '1.0.0',
    description:
      'Multi-tenant speaking practice and assessment API by XStudio. Browser auth uses HttpOnly cookies (sp_at access, sp_rt refresh). All tenant-owned routes derive tenant context from the session.',
  },
  servers: [{ url: '/api/v1' }],
  tags: [
    { name: 'Auth' },
    { name: 'Speaking' },
    { name: 'Submissions' },
    { name: 'Chats' },
    { name: 'People' },
    { name: 'Platform' },
  ],
  components: {
    securitySchemes: {
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'sp_at' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: { type: 'object' },
              requestId: { type: 'string' },
            },
          },
        },
      },
    },
  },
  security: [{ cookieAuth: [] }],
  paths: {
    '/health': { get: { tags: ['Platform'], summary: 'Health probe', security: [], responses: { 200: { description: 'OK' } } } },
    '/openapi.json': { get: { tags: ['Platform'], summary: 'This document', security: [], responses: { 200: { description: 'OpenAPI document' } } } },
    '/auth/tenants': { get: { tags: ['Auth'], summary: 'Public learning center directory', security: [], responses: { 200: { description: 'Tenant list' } } } },
    '/auth/signup': {
      post: {
        tags: ['Auth'],
        summary: 'Create a student account with an enrollment code',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['firstName', 'lastName', 'username', 'password', 'confirmPassword', 'enrollmentCode'],
                properties: {
                  firstName: { type: 'string' },
                  lastName: { type: 'string' },
                  username: { type: 'string' },
                  password: { type: 'string' },
                  confirmPassword: { type: 'string' },
                  appearance: { type: 'string', enum: ['light', 'dark', 'system'] },
                  enrollmentCode: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Session created' }, 400: { description: 'Validation error' }, 409: { description: 'Username taken' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Username + password sign in',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['username', 'password'], properties: { username: { type: 'string' }, password: { type: 'string' } } } } },
        },
        responses: { 200: { description: 'Session + tenant profile' }, 401: { description: 'Invalid credentials' }, 429: { description: 'Rate limited' } },
      },
    },
    '/auth/session': { get: { tags: ['Auth'], summary: 'Current session (silently refreshes)', security: [], responses: { 200: { description: 'authenticated: true|false' } } } },
    '/auth/refresh': { post: { tags: ['Auth'], summary: 'Rotate refresh token', security: [], responses: { 200: { description: 'New session' } } } },
    '/auth/logout': { post: { tags: ['Auth'], summary: 'Revoke token family and clear cookies', responses: { 200: { description: 'ok' } } } },
    '/auth/password': { post: { tags: ['Auth'], summary: 'Change password with current password', responses: { 200: { description: 'ok' }, 400: { description: 'Wrong current password' } } } },
    '/speaking/config': { get: { tags: ['Speaking'], summary: 'Recorder configuration, assigned tasks, speech provider status', responses: { 200: { description: 'config' } } } },
    '/speaking/drafts': { post: { tags: ['Speaking'], summary: 'Create or reuse a draft for a recording session', responses: { 201: { description: 'draft id' } } } },
    '/speaking/drafts/{id}': {
      patch: { tags: ['Speaking'], summary: 'Autosave transcript and segments', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'saved' } } },
      delete: { tags: ['Speaking'], summary: 'Discard an unsent draft', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'deleted' } } },
    },
    '/speaking/drafts/{id}/audio': { post: { tags: ['Speaking'], summary: 'Upload recording (multipart field audio)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'stored' } } } },
    '/speaking/drafts/{id}/analyze': { post: { tags: ['Speaking'], summary: 'Run grammar analysis without editing the transcript', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'findings' }, 502: { description: 'Grammar provider unavailable' } } } },
    '/speaking/drafts/{id}/submit': { post: { tags: ['Speaking'], summary: 'Send to assigned teacher (idempotent)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 201: { description: 'submitted' }, 409: { description: 'Already submitted' } } } },
    '/speaking/summary': { get: { tags: ['Speaking'], summary: 'Student dashboard aggregates', responses: { 200: { description: 'summary' } } } },
    '/submissions': { get: { tags: ['Submissions'], summary: 'List submissions visible to the caller', responses: { 200: { description: 'paged submissions' } } } },
    '/submissions/{id}': { get: { tags: ['Submissions'], summary: 'Submission detail with findings and grade', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'detail' }, 404: { description: 'Not found or unauthorized' } } } },
    '/submissions/{id}/audio': { get: { tags: ['Submissions'], summary: 'Authenticated audio stream', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'audio bytes' } } } },
    '/submissions/{id}/status': { patch: { tags: ['Submissions'], summary: 'Review status transition', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'ok' }, 409: { description: 'Invalid transition' } } } },
    '/submissions/{id}/findings': { post: { tags: ['Submissions'], summary: 'Teacher adds a correction span', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 201: { description: 'finding' } } } },
    '/submissions/{id}/findings/{findingId}': { delete: { tags: ['Submissions'], summary: 'Remove own teacher correction', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'findingId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'ok' } } } },
    '/submissions/{id}/grade': { post: { tags: ['Submissions'], summary: 'Persist a grade and feedback', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'grade' }, 400: { description: 'Out-of-scale score' } } } },
    '/chats': {
      get: { tags: ['Chats'], summary: 'Conversation list', responses: { 200: { description: 'conversations' } } },
      post: { tags: ['Chats'], summary: 'Student opens a conversation with an assigned teacher', responses: { 201: { description: 'conversation id' } } },
    },
    '/chats/{id}/messages': {
      get: { tags: ['Chats'], summary: 'Paginated messages (marks read)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'messages' } } },
      post: { tags: ['Chats'], summary: 'Send a text message', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 201: { description: 'message' } } },
    },
    '/users': {
      get: { tags: ['People'], summary: 'Role-scoped directory', responses: { 200: { description: 'users' } } },
      post: { tags: ['People'], summary: 'Center admin creates a user', responses: { 201: { description: 'user + temp password' } } },
    },
    '/users/me': {
      get: { tags: ['People'], summary: 'Current profile', responses: { 200: { description: 'user' } } },
      patch: { tags: ['People'], summary: 'Update profile and preferences', responses: { 200: { description: 'user' } } },
    },
    '/users/teachers': { get: { tags: ['People'], summary: 'Active teachers in the center', responses: { 200: { description: 'teachers' } } } },
    '/users/{id}': {
      patch: {
        tags: ['People'],
        summary: 'Center admin edits an account (name, status, level)',
        description: 'Role is not editable here: sending `role` returns 400 rather than silently ignoring the change. Unknown fields are rejected.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'updated user' }, 400: { description: 'unsupported or invalid field' } },
      },
    },
    '/users/{id}/reset-password': { post: { tags: ['People'], summary: 'Issue a one-time password (center admin)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'temporaryPassword' } } } },
    '/users/students/{id}': { get: { tags: ['People'], summary: 'Authorized student profile and progress', responses: { 200: { description: 'student' } } } },
    '/users/groups': { post: { tags: ['People'], summary: 'Create a class group', responses: { 201: { description: 'group' } } } },
    '/users/groups/all': { get: { tags: ['People'], summary: 'List groups', responses: { 200: { description: 'groups' } } } },
    '/users/assignments': { get: { tags: ['People'], summary: 'Teacher-student assignments', responses: { 200: { description: 'assignments' } } }, post: { tags: ['People'], summary: 'Assign teacher to student', responses: { 201: { description: 'ok' } } } },
    '/users/tasks': { get: { tags: ['People'], summary: 'Speaking tasks', responses: { 200: { description: 'tasks' } } }, post: { tags: ['People'], summary: 'Create a speaking task', responses: { 201: { description: 'task' } } } },
    '/users/notifications': { get: { tags: ['People'], summary: 'Notifications + unread count', responses: { 200: { description: 'notifications' } } } },
    '/settings': { get: { tags: ['Platform'], summary: 'Tenant branding, settings, integration status', responses: { 200: { description: 'settings' } } }, patch: { tags: ['Platform'], summary: 'Update tenant settings (center admin)', responses: { 200: { description: 'ok' } } } },
    '/analytics/tenant': { get: { tags: ['Platform'], summary: 'Center analytics', responses: { 200: { description: 'analytics' } } } },
    '/analytics/teacher': { get: { tags: ['Platform'], summary: 'Teacher workload and distribution', responses: { 200: { description: 'analytics' } } } },
    '/quotes': { get: { tags: ['Platform'], summary: 'Verified motivational quotes', responses: { 200: { description: 'quotes' } } } },
    '/admin/overview': { get: { tags: ['Platform'], summary: 'Super admin platform overview', responses: { 200: { description: 'overview' } } } },
    '/admin/tenants': { get: { tags: ['Platform'], summary: 'All learning centers', responses: { 200: { description: 'tenants' } } }, post: { tags: ['Platform'], summary: 'Onboard a learning center', responses: { 201: { description: 'tenant' } } } },
    '/admin/tenants/{id}': { patch: { tags: ['Platform'], summary: 'Update or suspend a learning center', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'ok' } } } },
    '/admin/tenants/{id}/admin': { post: { tags: ['Platform'], summary: 'Create the first center admin', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 201: { description: 'user + temp password' } } } },
    '/admin/audit': { get: { tags: ['Platform'], summary: 'Audit log', responses: { 200: { description: 'audit entries' } } } },
    '/admin/health': { get: { tags: ['Platform'], summary: 'System health and integrations', responses: { 200: { description: 'health' } } } },
  },
};
