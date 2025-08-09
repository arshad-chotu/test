import { useEffect, useMemo, useState } from 'react'
import './App.css'
import axios from 'axios'

function Textarea({ label, value, onChange, placeholder, rows = 6 }) {
  return (
    <div className="field">
      <label>{label}</label>
      <textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={rows} />
    </div>
  )
}

function Input({ label, value, onChange, placeholder, type = 'text' }) {
  return (
    <div className="field">
      <label>{label}</label>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  )
}

function Toggle({ label, checked, onChange }) {
  return (
    <div className="field inline">
      <label>{label}</label>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </div>
  )
}

function Section({ title, children, actions }) {
  return (
    <section>
      <header>
        <h3>{title}</h3>
        <div className="actions">{actions}</div>
      </header>
      <div className="content">{children}</div>
    </section>
  )
}

function FileRow({ file, selected, onToggle }) {
  return (
    <div className={`row ${selected ? 'selected' : ''}`} onClick={() => onToggle(file)}>
      <input type="checkbox" checked={selected} onChange={() => onToggle(file)} />
      <span className="path">{file.path}</span>
      <span className="size">{file.size ? `${file.size} B` : ''}</span>
    </div>
  )
}

function App() {
  const [serverUrl, setServerUrl] = useState(import.meta.env.VITE_SERVER_URL || 'http://localhost:8080')
  const [owner, setOwner] = useState('')
  const [repo, setRepo] = useState('')
  const [token, setToken] = useState('')
  const [branch, setBranch] = useState('')

  const [loading, setLoading] = useState(false)
  const [files, setFiles] = useState([])
  const [selectedPaths, setSelectedPaths] = useState(new Set())

  const [summaries, setSummaries] = useState([])
  const [selectedSummaryIdx, setSelectedSummaryIdx] = useState(null)

  const [generatedCode, setGeneratedCode] = useState('')
  const [testPath, setTestPath] = useState('__tests__/ai.generated.test.ts')

  const headers = useMemo(() => (token ? { 'x-github-token': token } : {}), [token])

  async function listFiles() {
    if (!owner || !repo) return
    setLoading(true)
    try {
      const { data } = await axios.get(`${serverUrl}/api/github/files`, {
        params: { owner, repo, ref: branch || undefined },
        headers,
      })
      setFiles(data.files || [])
      setBranch(data.branch || branch)
    } catch (e) {
      alert('Failed to fetch files: ' + (e?.response?.data?.error || e.message))
    } finally {
      setLoading(false)
    }
  }

  function toggleSelect(file) {
    const next = new Set(selectedPaths)
    if (next.has(file.path)) next.delete(file.path)
    else next.add(file.path)
    setSelectedPaths(next)
  }

  async function generateSummaries() {
    const filesArr = Array.from(selectedPaths)
    if (filesArr.length === 0) return alert('Select at least one file')
    setLoading(true)
    try {
      const { data } = await axios.post(`${serverUrl}/api/ai/summarize`, {
        owner, repo, files: filesArr,
      }, { headers })
      setSummaries(data.summaries || [])
      setSelectedSummaryIdx(null)
      setGeneratedCode('')
    } catch (e) {
      alert('Failed to summarize: ' + (e?.response?.data?.error || e.message))
    } finally {
      setLoading(false)
    }
  }

  async function generateCode() {
    if (selectedSummaryIdx == null) return alert('Pick a summary')
    const filesArr = Array.from(selectedPaths)
    setLoading(true)
    try {
      const { data } = await axios.post(`${serverUrl}/api/ai/generate`, {
        owner, repo,
        summary: summaries[selectedSummaryIdx],
        files: filesArr,
      }, { headers })
      setGeneratedCode(data.code || '')
    } catch (e) {
      alert('Failed to generate: ' + (e?.response?.data?.error || e.message))
    } finally {
      setLoading(false)
    }
  }

  async function createPr() {
    if (!generatedCode) return alert('Generate code first')
    setLoading(true)
    try {
      const { data } = await axios.post(`${serverUrl}/api/github/create-pr`, {
        owner,
        repo,
        base: branch || undefined,
        branch: undefined,
        files: [
          { path: testPath, content: generatedCode, message: `Add AI test: ${testPath}` },
        ],
        title: 'Add AI generated tests',
        body: 'Created by TestGen app',
      }, { headers })
      alert(`PR created: ${data.url}`)
    } catch (e) {
      alert('Failed to create PR: ' + (e?.response?.data?.error || e.message))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="container">
      <h1>AI Test Case Generator</h1>
      <div className="grid two">
        <Section title="Repository" actions={(
          <button onClick={listFiles} disabled={loading || !owner || !repo}>List Files</button>
        )}>
          <Input label="Backend URL" value={serverUrl} onChange={setServerUrl} placeholder="http://localhost:8080" />
          <Input label="GitHub Owner" value={owner} onChange={setOwner} placeholder="org or user" />
          <Input label="Repository" value={repo} onChange={setRepo} placeholder="repo" />
          <Input label="Branch (optional)" value={branch} onChange={setBranch} placeholder="main" />
          <Input label="GitHub Token" value={token} onChange={setToken} placeholder="ghp_... (optional)" />
        </Section>
        <Section title="Selected Output" actions={(
          <>
            <button onClick={generateSummaries} disabled={loading || selectedPaths.size === 0}>Summarize</button>
            <button onClick={generateCode} disabled={loading || selectedSummaryIdx == null}>Generate Code</button>
            <button onClick={createPr} disabled={loading || !generatedCode}>Create PR</button>
          </>
        )}>
          <Input label="Test file path" value={testPath} onChange={setTestPath} placeholder="__tests__/Component.test.tsx" />
          <Textarea label="Generated Test Code" value={generatedCode} onChange={setGeneratedCode} placeholder="/* generated code */" rows={18} />
        </Section>
      </div>

      <div className="grid two">
        <Section title={`Files (${files.length})`}>
          <div className="list">
            {files.map((f) => (
              <FileRow key={f.path} file={f} selected={selectedPaths.has(f.path)} onToggle={toggleSelect} />
            ))}
          </div>
        </Section>
        <Section title={`Summaries (${summaries.length})`}>
          <div className="list">
            {summaries.map((s, idx) => (
              <div key={idx} className={`card ${selectedSummaryIdx === idx ? 'selected' : ''}`} onClick={() => setSelectedSummaryIdx(idx)}>
                <div className="card-title">{s.title || s.id}</div>
                <div className="card-subtitle">{Array.isArray(s.targetFiles) ? s.targetFiles.join(', ') : (s.files || []).join(', ')}</div>
                <div className="card-body">{s.summary}</div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      {loading && <div className="overlay">Working...</div>}
    </div>
  )
}

export default App
