import { createBackendApp } from './app.ts';
import { InMemoryRepository } from './store/inMemoryRepository.ts';

const port = Number(process.env.BACKEND_POC_PORT ?? 4000);

const alphaAdminPassword = process.env.POC_ALPHA_ADMIN_PASSWORD;
const alphaTeacherPassword = process.env.POC_ALPHA_TEACHER_PASSWORD;
const betaAdminPassword = process.env.POC_BETA_ADMIN_PASSWORD;
const betaTeacherPassword = process.env.POC_BETA_TEACHER_PASSWORD;

if (
  !alphaAdminPassword ||
  !alphaTeacherPassword ||
  !betaAdminPassword ||
  !betaTeacherPassword
) {
  console.error(
    'Missing required POC_*_PASSWORD environment variables to start standalone server.',
  );
  process.exit(1);
}

const repo = new InMemoryRepository({
  alphaAdminPassword,
  alphaTeacherPassword,
  betaAdminPassword,
  betaTeacherPassword,
});

const app = createBackendApp({ repo });

app.listen(port, '127.0.0.1', () => {
  console.log(`Backend PoC server listening on http://127.0.0.1:${port}`);
});
