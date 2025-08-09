const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { Octokit } = require('@octokit/rest');
const { Base64 } = require('js-base64');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

function getGithubToken(req) {
  return req.header('x-github-token') || process.env.GITHUB_TOKEN || '';
}

function getOctokit(req) {
  const token = getGithubToken(req);
  return new Octokit({ auth: token || undefined });
}

const DEFAULT_BRANCH = 'main';

app.get('/api/health', (_, res) => {
  res.json({ status: 'ok' });
});

async function getTreeAtBranch(octokit, owner, repo, branch) {
  const { data: refData } = await octokit.git.getRef({ owner, repo, ref: `heads/${branch}` });
  const commitSha = refData.object.sha;
  const { data: commit } = await octokit.git.getCommit({ owner, repo, commit_sha: commitSha });
  const treeSha = commit.tree.sha;
  const { data: treeData } = await octokit.git.getTree({ owner, repo, tree_sha: treeSha, recursive: 'true' });
  return treeData.tree || [];
}

app.get('/api/github/files', async (req, res) => {
  try {
    const owner = req.query.owner;
    const repo = req.query.repo;
    const ref = req.query.ref || DEFAULT_BRANCH;
    if (!owner || !repo) {
      return res.status(400).json({ error: 'owner and repo are required' });
    }
    const octokit = getOctokit(req);
    const { data: repoData } = await octokit.repos.get({ owner, repo });
    const defaultBranch = repoData.default_branch || ref;

    const tree = await getTreeAtBranch(octokit, owner, repo, defaultBranch);

    const codeExtensions = ['.js', '.jsx', '.ts', '.tsx', '.py', '.java', '.go', '.rb', '.cs', '.php', '.kt'];
    const files = tree
      .filter((n) => n.type === 'blob')
      .filter((n) => codeExtensions.some((ext) => (n.path || '').endsWith(ext)))
      .map((n) => ({ path: n.path, sha: n.sha, size: n.size }));

    res.json({ branch: defaultBranch, files });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list files', details: String(err) });
  }
});

async function fetchFileContent(octokit, owner, repo, path, ref) {
  const { data } = await octokit.repos.getContent({ owner, repo, path, ref });
  if (Array.isArray(data)) throw new Error('Path is a directory');
  const content = Base64.decode(data.content || '');
  return content;
}

async function getFetch() {
  if (typeof fetch !== 'undefined') return fetch;
  const mod = await import('node-fetch');
  return mod.default;
}

async function callGemini(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const fetchFn = await getFetch();
    const resp = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 2048 },
      }),
    });
    const json = await resp.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return text;
  } catch (e) {
    console.error('Gemini error', e);
    return null;
  }
}

function naiveSummaries(filesWithContent) {
  return filesWithContent.map((f, idx) => ({
    id: `TC${idx + 1}`,
    title: `Tests for ${f.path}`,
    summary: `Add unit tests for exported functions/components in ${f.path}. Focus on happy paths and edge cases.`,
    targetFiles: [f.path],
  }));
}

app.post('/api/ai/summarize', async (req, res) => {
  try {
    const { owner, repo, files, ref } = req.body; // files: array of paths
    if (!owner || !repo || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'owner, repo, and files[] are required' });
    }
    const octokit = getOctokit(req);
    const filesWithContent = [];
    for (const p of files.slice(0, 10)) {
      try {
        const content = await fetchFileContent(octokit, owner, repo, p, ref || DEFAULT_BRANCH);
        filesWithContent.push({ path: p, content });
      } catch {
        // ignore individual failures
      }
    }
    const joined = filesWithContent
      .map((f) => `FILE: ${f.path}\n\n${f.content.substring(0, 4000)}`)
      .join('\n\n---\n\n');
    const prompt = `You are a senior test engineer. Given multiple source files, propose a concise list of 3-6 high-impact test cases that could be written using Jest and React Testing Library (for React) or Jest for Node modules. Output JSON array with objects { id, title, summary, targetFiles } where id is short like TC1, title is one line, summary is 2-3 lines, targetFiles is an array of file paths.\n\n${joined}`;
    const aiText = await callGemini(prompt);
    let parsed;
    if (aiText) {
      try {
        const match = aiText.match(/\[[\s\S]*\]/);
        parsed = JSON.parse(match ? match[0] : aiText);
      } catch {
        parsed = null;
      }
    }
    const summaries = parsed && Array.isArray(parsed) && parsed.length > 0 ? parsed : naiveSummaries(filesWithContent);
    res.json({ summaries });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to summarize', details: String(err) });
  }
});

app.post('/api/ai/generate', async (req, res) => {
  try {
    const { owner, repo, summary, files, ref } = req.body; // summary: { id, title, summary, targetFiles }
    if (!summary || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'summary and files[] are required' });
    }
    const octokit = getOctokit(req);
    const filesWithContent = [];
    for (const p of files.slice(0, 5)) {
      try {
        const content = await fetchFileContent(octokit, owner, repo, p, ref || DEFAULT_BRANCH);
        filesWithContent.push({ path: p, content });
      } catch {}
    }
    const joined = filesWithContent
      .map((f) => `FILE: ${f.path}\n\n${f.content.substring(0, 6000)}`)
      .join('\n\n---\n\n');
    const prompt = `Generate Jest test code. Prefer React Testing Library for React components. Use CommonJS or ESM according to file style; default to ESM. Include imports and mock external dependencies where appropriate. Ensure tests are deterministic. Output only code. Context files below. Test objective: ${summary.title} — ${summary.summary}.\n\n${joined}`;
    let code = await callGemini(prompt);
    if (!code) {
      code = `// Auto-generated test stub for: ${files.join(', ')}\nimport { describe, it, expect } from 'vitest';\n\ndescribe('Auto tests', () => {\n  it('should have a placeholder test', () => {\n    expect(true).toBe(true);\n  });\n});\n`;
    }
    code = code.replace(/^```[a-zA-Z]*\n/, '').replace(/\n```\s*$/, '');
    res.json({ code });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate code', details: String(err) });
  }
});

app.post('/api/github/create-pr', async (req, res) => {
  try {
    const { owner, repo, base = DEFAULT_BRANCH, branch = `tests/ai-${Date.now()}`, files, title = 'Add AI-generated tests', body = 'Auto-generated by TestGen App' } = req.body;
    if (!owner || !repo || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'owner, repo, and files[] are required' });
    }
    const octokit = getOctokit(req);

    const { data: baseRef } = await octokit.git.getRef({ owner, repo, ref: `heads/${base}` });
    const baseSha = baseRef.object.sha;

    try {
      await octokit.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: baseSha });
    } catch (e) {
      // branch may already exist
    }

    for (const f of files) {
      const path = f.path.startsWith('/') ? f.path.slice(1) : f.path;
      const message = f.message || `Add test: ${path}`;
      const contentB64 = Base64.encode(f.content);
      let existingSha;
      try {
        const { data } = await octokit.repos.getContent({ owner, repo, path, ref: branch });
        if (!Array.isArray(data)) existingSha = data.sha;
      } catch {}
      await octokit.repos.createOrUpdateFileContents({
        owner,
        repo,
        path,
        message,
        content: contentB64,
        branch,
        sha: existingSha,
      });
    }

    const { data: pr } = await octokit.pulls.create({ owner, repo, title, head: branch, base, body });
    res.json({ prNumber: pr.number, url: pr.html_url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create PR', details: String(err) });
  }
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
