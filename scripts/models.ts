/** Shows which configured models the providers really offer (GET /models). Needs keys in .env.local. */
import { llmProviders } from '../src/lib/config';
import { listModels } from '../src/lib/llm/client';

try {
  process.loadEnvFile('.env.local');
} catch {
  // Keys may also come from the environment.
}
async function main() {
  const providers = llmProviders();
  if (!providers.length) console.log('No keys found. Set GROQ_API_KEY or GEMINI_API_KEY.');
  for (const p of providers) {
    const available = await listModels(p);
    console.log(p.name, p.models.map((m) => `${available.includes(m) ? 'yes' : 'no '} ${m}`));
  }
}
void main();
