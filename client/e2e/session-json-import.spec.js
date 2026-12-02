import { expect, test } from '@playwright/test';
import {
  addQuestionToSessionViaApi,
  apiJson,
  createCourseViaApi,
  createQuestionViaApi,
  createSessionViaApi,
  expectNoCriticalAccessibilityViolations,
  loginViaUi,
  seedUsers,
} from './helpers.js';

for (const quiz of [false, true]) {
  test(`import ${quiz ? 'quiz' : 'interactive session'} JSON from the course and append questions in the editor`, async ({ page, request }) => {
    const { professor } = await seedUsers(request, { student: false });
    const token = professor.token;
    const course = await createCourseViaApi(request, token);
    const dates = {
      date: '2025-01-10T12:00:00.000Z',
      ...(quiz ? { quizStart: '2025-01-10T12:00:00.000Z', quizEnd: '2025-01-10T14:00:00.000Z' } : {}),
    };
    const source = await createSessionViaApi(request, token, course._id, {
      name: `Exported ${quiz ? 'quiz' : 'interactive session'}`, quiz, ...dates,
    });
    const question = await createQuestionViaApi(request, token, {
      type: 2, content: 'Question to transfer', courseId: course._id, sessionId: source._id,
      sessionOptions: { points: 5 },
    });
    await addQuestionToSessionViaApi(request, token, source._id, question._id);
    const slide = await createQuestionViaApi(request, token, {
      type: 6, content: 'Instructions slide', courseId: course._id, sessionId: source._id,
    });
    await addQuestionToSessionViaApi(request, token, source._id, slide._id);
    await loginViaUi(page, professor.email, professor.password, /\/prof$/);
    await page.goto(`/prof/course/${course._id}/session/${source._id}`);
    await page.getByRole('button', { name: 'Export Session', exact: true }).click();
    await page.getByRole('button', { name: 'JSON', exact: true }).click();
    const downloadPromise = page.waitForEvent('download', { timeout: 10_000 });
    await page.getByRole('button', { name: 'Download JSON', exact: true }).click();
    const exportFile = await (await downloadPromise).path();

    // Import from the opposite tab: the file, not the selected tab, determines the type.
    await page.goto(`/prof/course/${course._id}?tab=${quiz ? 0 : 1}`);
    await page.getByRole('button', { name: 'Create Session', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Import Session JSON', exact: true })).toBeVisible();
    await expectNoCriticalAccessibilityViolations(page);
    const input = page.getByLabel('Import session JSON file', { exact: true });
    await input.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
    await expect(page.getByRole('alert')).toContainText('Choose a valid session JSON export file.');
    const responsePromise = page.waitForResponse((response) => response.url().endsWith(`/courses/${course._id}/sessions/import`) && response.request().method() === 'POST');
    await input.setInputFiles(exportFile);
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    const { session: imported } = await response.json();
    expect(imported).toMatchObject({ quiz, status: 'hidden', ...dates });
    expect(imported._id).not.toBe(source._id);
    expect(imported.questions).toHaveLength(2);
    await expect(page).toHaveURL(new RegExp(`/session/${imported._id}\\?returnTab=${quiz ? 1 : 0}$`));

    await page.getByLabel('Import questions from session JSON file', { exact: true }).setInputFiles(exportFile);
    const dialog = page.getByRole('dialog', { name: 'Import Questions', exact: true });
    await expect(dialog).toBeVisible();
    await expectNoCriticalAccessibilityViolations(page);
    await dialog.getByRole('checkbox', { name: 'Question 2', exact: true }).uncheck();
    await dialog.getByRole('button', { name: 'Import Questions', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Questions imported');
    await expect(page).toHaveURL(new RegExp(`/session/${imported._id}\\?returnTab=${quiz ? 1 : 0}$`));
    await page.reload();
    await expect(page.getByRole('button', { name: 'Import Questions', exact: true })).toBeVisible();
    const { body } = await apiJson(request, 'GET', `/sessions/${imported._id}`, { token });
    expect(body.session.questions.slice(0, 2)).toEqual(imported.questions);
    expect(body.session.questions).toHaveLength(3);
    expect(body.session).toMatchObject({ name: source.name, quiz, status: 'hidden', ...dates });
    const { body: appended } = await apiJson(request, 'GET', `/questions/${body.session.questions[2]}`, { token });
    expect(appended.question.content).toBe('Question to transfer');
    expect(appended.question.sessionOptions.points).toBe(5);
  });
}
