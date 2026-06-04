import { useState, useEffect, useCallback, useRef } from 'react'
import './App.css'

interface VideoFile {
  name: string;
  path: string;
  annotated: boolean;
}

interface Annotation {
  id: string;
  start_time: number;
  end_time: number;
  description: string;
  color?: string;
}

interface DirData {
  path: string;
  directories: string[];
  videos: VideoFile[];
}

const COLORS = ['#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#64d2ff', '#ffd60a'];

function App() {
  const [currentPath, setCurrentPath] = useState(localStorage.getItem('dji-path') || '/Users/pampang/workspace/dji-nano-video-handler-gemini');
  const [dirData, setDirData] = useState<DirData | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<VideoFile | null>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const [duration, setDuration] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [selectionStart, setSelectionStart] = useState<number | null>(null);
  const [selectionEnd, setSelectionEnd] = useState<number | null>(null);
  const [currentDescription, setCurrentDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [gridZoom, setGridZoom] = useState(Number(localStorage.getItem('dji-zoom')) || 180);
  const [sidebarWidth, setSidebarWidth] = useState(Number(localStorage.getItem('dji-sidebar-w')) || 260);
  const [explorerHeight, setExplorerHeight] = useState(Number(localStorage.getItem('dji-explorer-h')) || 300);
  
  const inputRef = useRef<HTMLInputElement>(null);
  const breadcrumbRef = useRef<HTMLDivElement>(null);
  const isResizingW = useRef(false);
  const isResizingH = useRef(false);

  const loadPath = useCallback(async (path: string) => {
    try {
      const res = await fetch(`/api/scan?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      setDirData(data);
      setCurrentPath(path);
      localStorage.setItem('dji-path', path);
      setTimeout(() => { if (breadcrumbRef.current) breadcrumbRef.current.scrollLeft = breadcrumbRef.current.scrollWidth; }, 50);
    } catch (err) { console.error(err); }
  }, []);

  useEffect(() => { loadPath(currentPath); }, [loadPath]);

  const selectVideo = async (video: VideoFile) => {
    if (!video) return;
    setSelectedVideo(video);
    localStorage.setItem('dji-last-video', video.path);
    setFrames([]); setAnnotations([]); setSelectionStart(null); setSelectionEnd(null); setFocusedIndex(0); setGenerating(true);
    try {
      const [storyRes, annoRes] = await Promise.all([
        fetch('/api/storyboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoPath: video.path }) }),
        fetch(`/api/annotation?videoPath=${encodeURIComponent(video.path)}`)
      ]);
      const storyData = await storyRes.json();
      setFrames(storyData.frames || []);
      setDuration(storyData.duration || 0);
      const annoData = await annoRes.json();
      if (annoData.annotations) {
        setAnnotations(annoData.annotations.map((a: any, i: number) => ({ ...a, id: a.id || `anno-${i}`, color: COLORS[i % COLORS.length] })));
      }
    } catch (err) { console.error(err); } finally { setGenerating(false); }
  };

  useEffect(() => {
    const lastVideoPath = localStorage.getItem('dji-last-video');
    if (dirData && lastVideoPath && !selectedVideo) {
      const v = dirData.videos.find(vid => vid.path === lastVideoPath);
      if (v) selectVideo(v);
    }
  }, [dirData]);

  const toggleSelection = useCallback((index: number) => {
    setFocusedIndex(index);
    if (selectionStart === null || (selectionStart !== null && selectionEnd !== null)) {
      setSelectionStart(index); setSelectionEnd(null);
    } else {
      const start = Math.min(selectionStart, index);
      const end = Math.max(selectionStart, index);
      setSelectionStart(start); setSelectionEnd(end);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [selectionStart, selectionEnd]);

  const saveAnnotation = async () => {
    if (!selectedVideo) return;
    setSaving(true);
    let updated;
    if (editingId) {
      updated = annotations.map(a => a.id === editingId ? { ...a, description: currentDescription } : a);
    } else {
      if (selectionStart === null || selectionEnd === null) return;
      const startTime = (selectionStart / frames.length) * duration;
      const endTime = (selectionEnd / frames.length) * duration;
      updated = [...annotations, { id: `anno-${Date.now()}`, start_time: startTime, end_time: endTime, description: currentDescription, color: COLORS[annotations.length % COLORS.length] }];
    }
    try {
      await fetch('/api/annotate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoPath: selectedVideo.path, annotations: updated }) });
      setAnnotations(updated);
      setDirData(prev => prev ? { ...prev, videos: prev.videos.map(v => v.path === selectedVideo.path ? { ...v, annotated: true } : v) } : null);
      setSelectionStart(null); setSelectionEnd(null); setCurrentDescription(''); setEditingId(null);
    } catch (err) { console.error(err); } finally { setSaving(false); }
  };

  const deleteAnnotation = async (id: string) => {
    if (!selectedVideo) return;
    const updated = annotations.filter(a => a.id !== id);
    try {
      await fetch('/api/annotate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoPath: selectedVideo.path, annotations: updated }) });
      setAnnotations(updated);
      if (updated.length === 0) {
        setDirData(prev => prev ? { ...prev, videos: prev.videos.map(v => v.path === selectedVideo.path ? { ...v, annotated: false } : v) } : null);
      }
    } catch (err) { console.error(err); }
  };

  const deleteVideoPermanently = async () => {
    if (!selectedVideo || !dirData) return;
    if (!confirm(`PERMANENTLY DELETE "${selectedVideo.name}" and its associated files? This cannot be undone.`)) return;
    try {
      await fetch('/api/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoPath: selectedVideo.path })
      });
      const idx = dirData.videos.findIndex(v => v.path === selectedVideo.path);
      const remaining = dirData.videos.filter(v => v.path !== selectedVideo.path);
      const nextIdx = idx < remaining.length ? idx : remaining.length - 1;
      const nextVideo = nextIdx >= 0 ? remaining[nextIdx] : null;
      setDirData({ ...dirData, videos: remaining });
      if (nextVideo) selectVideo(nextVideo);
      else setSelectedVideo(null);
    } catch (err) { console.error(err); }
  };

  const recallAnnotation = (anno: Annotation) => {
    const startIdx = Math.floor((anno.start_time / duration) * frames.length);
    const endIdx = Math.floor((anno.end_time / duration) * frames.length);
    setSelectionStart(startIdx); setSelectionEnd(endIdx); setFocusedIndex(startIdx); setEditingId(anno.id); setCurrentDescription(anno.description);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      if (e.key === 'Escape') { setEditingId(null); setCurrentDescription(''); (e.target as HTMLElement).blur(); }
      return;
    }
    if (zoomIndex !== null) {
      if (e.key === 'ArrowRight') setZoomIndex(p => Math.min(p! + 1, frames.length - 1));
      if (e.key === 'ArrowLeft') setZoomIndex(p => Math.max(p! - 1, 0));
      if (e.key === 'Escape' || e.key === 'z') setZoomIndex(null);
      return;
    }
    if (e.key === 'ArrowRight') setFocusedIndex(p => Math.min(p + 1, frames.length - 1));
    if (e.key === 'ArrowLeft') setFocusedIndex(p => Math.max(p - 1, 0));
    if (e.key === 'ArrowDown') {
      const rowCount = Math.floor((window.innerWidth - sidebarWidth - 48) / (gridZoom + 10));
      setFocusedIndex(p => Math.min(p + rowCount, frames.length - 1));
    }
    if (e.key === 'ArrowUp') {
      const rowCount = Math.floor((window.innerWidth - sidebarWidth - 48) / (gridZoom + 10));
      setFocusedIndex(p => Math.max(p - rowCount, 0));
    }
    if (e.key === ' ') { e.preventDefault(); toggleSelection(focusedIndex); }
    if (e.key === 'p') fetch('/api/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoPath: selectedVideo?.path }) });
    if (e.key === 'z') setZoomIndex(focusedIndex);
    if (e.key === 'x') deleteVideoPermanently();
    if (e.key === 'Escape') { setSelectionStart(null); setSelectionEnd(null); setZoomIndex(null); }
    if (e.key === ']' && dirData) {
      const idx = dirData.videos.findIndex(v => v.path === selectedVideo?.path);
      if (idx < dirData.videos.length - 1) selectVideo(dirData.videos[idx + 1]);
    }
    if (e.key === '[' && dirData) {
      const idx = dirData.videos.findIndex(v => v.path === selectedVideo?.path);
      if (idx > 0) selectVideo(dirData.videos[idx - 1]);
    }
  }, [focusedIndex, frames, selectionStart, selectionEnd, selectedVideo, dirData, toggleSelection, gridZoom, zoomIndex, duration, sidebarWidth]);

  useEffect(() => { window.addEventListener('keydown', handleKeyDown); return () => window.removeEventListener('keydown', handleKeyDown); }, [handleKeyDown]);

  const handleMouseDownW = () => { isResizingW.current = true; document.body.style.cursor = 'ew-resize'; };
  const handleMouseDownH = () => { isResizingH.current = true; document.body.style.cursor = 'ns-resize'; };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isResizingW.current) {
        const newWidth = Math.max(200, Math.min(600, e.clientX));
        setSidebarWidth(newWidth);
        localStorage.setItem('dji-sidebar-w', String(newWidth));
      }
      if (isResizingH.current) {
        const newHeight = Math.max(100, Math.min(window.innerHeight - 200, e.clientY));
        setExplorerHeight(newHeight);
        localStorage.setItem('dji-explorer-h', String(newHeight));
      }
    };
    const handleMouseUp = () => { isResizingW.current = false; isResizingH.current = false; document.body.style.cursor = 'default'; };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => { window.removeEventListener('mousemove', handleMouseMove); window.removeEventListener('mouseup', handleMouseUp); };
  }, []);

  const getBreadcrumbs = () => {
    const parts = currentPath.split('/').filter(Boolean);
    return parts.map((part, i) => ({ name: part, path: '/' + parts.slice(0, i + 1).join('/') }));
  };

  const isInSelectionRange = (i: number) => {
    if (selectionStart === null) return false;
    if (selectionEnd === null) return i === selectionStart;
    return i >= Math.min(selectionStart, selectionEnd) && i <= Math.max(selectionStart, selectionEnd);
  };

  return (
    <div className="app-shell full-window">
      <nav className="sidebar narrow" style={{ width: sidebarWidth }}>
        <div className="sidebar-section" style={{ height: explorerHeight, maxHeight: 'none' }}>
          <div className="section-title">EXPLORER</div>
          <div className="breadcrumb-nav" ref={breadcrumbRef}>
            {getBreadcrumbs().map((bc, i) => (
              <span key={bc.path} className="bc-item">
                <span className="bc-name" onClick={() => loadPath(bc.path)}>{bc.name}</span>
                {i < getBreadcrumbs().length - 1 && <span className="bc-sep">/</span>}
              </span>
            ))}
          </div>
          <ul className="dir-tree">
            {dirData?.directories.map(d => <li key={d} onClick={() => loadPath(currentPath.endsWith('/') ? `${currentPath}${d}` : `${currentPath}/${d}`)} className="dir-item">📁 {d}</li>)}
          </ul>
        </div>
        
        <div className="h-resizer" onMouseDown={handleMouseDownH}></div>

        <div className="sidebar-section fill">
          <div className="section-title">VIDEOS ({dirData?.videos.length || 0})</div>
          <ul className="video-list">
            {dirData?.videos.map(v => (
              <li key={v.path} className={`${selectedVideo?.path === v.path ? 'active' : ''} ${v.annotated ? 'done' : ''}`} onClick={() => selectVideo(v)}>
                <span className="v-name">{v.name}</span>
                {v.annotated && <span className="v-check">●</span>}
              </li>
            ))}
          </ul>
        </div>
        <div className="shortcuts-guide">
          <div className="guide-grid">
            <span>[ ]</span> <span>Nav Video</span>
            <span>Space</span> <span>Select</span>
            <span>P / Z</span> <span>Play/Zoom</span>
            <span>X</span> <span>DELETE</span>
          </div>
        </div>
      </nav>

      <div className="resizer" onMouseDown={handleMouseDownW}></div>

      <main className="main-stage">
        {selectedVideo ? (
          <div className="editor-view">
            <header className="view-header compact">
              <div className="title-area">
                <h1>{selectedVideo.name} <span className="meta">{duration.toFixed(1)}s</span></h1>
              </div>
              <div className="header-controls">
                <div className="zoom-control"><span>Size</span><input type="range" min="100" max="400" value={gridZoom} onChange={e => { setGridZoom(Number(e.target.value)); localStorage.setItem('dji-zoom', e.target.value); }} /></div>
                <button className="discard-btn" onClick={deleteVideoPermanently}>DELETE FILE (X)</button>
                <button className="play-sys-btn" onClick={() => fetch('/api/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoPath: selectedVideo.path }) })}>Open (P)</button>
              </div>
            </header>

            <div className="grid-container">
              {generating ? <div className="loader-box"><div className="spinner"></div><p>Scanning...</p></div> : (
                <div className="frames-grid density-high" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${gridZoom}px, 1fr))` }}>
                  {frames.map((f, i) => {
                    const time = (i / frames.length) * duration;
                    const activeAnnos = annotations.filter(a => time >= a.start_time && time <= a.end_time);
                    return (
                      <div key={i} className={`grid-frame ${isInSelectionRange(i) ? 'in-selection' : ''} ${focusedIndex === i ? 'focused' : ''}`} onClick={() => toggleSelection(i)} onDoubleClick={() => setZoomIndex(i)}>
                        <img src={f} alt="" />
                        <div className="frame-label">{time.toFixed(1)}s</div>
                        <div className="anno-indicator">{activeAnnos.map((a, ai) => <div key={ai} className="dot" style={{backgroundColor: a.color}}></div>)}</div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="annotations-tray">
              {annotations.map(a => (
                <div key={a.id} className="anno-card" style={{borderTop: `3px solid ${a.color}`}} onClick={() => recallAnnotation(a)}>
                  <div className="anno-header">
                    <span className="anno-time" style={{color: a.color}}>{a.start_time.toFixed(1)}s - {a.end_time.toFixed(1)}s</span>
                    <button className="delete-btn" title="Delete" onClick={(e) => { e.stopPropagation(); deleteAnnotation(a.id); }}>✕</button>
                  </div>
                  <div className="anno-text">{a.description}</div>
                </div>
              ))}
            </div>

            {(editingId || (selectionStart !== null && selectionEnd !== null)) && (
              <div className="floating-input-bar">
                <div className="bar-label">{editingId ? 'EDITING' : 'NEW PIN'}</div>
                <input ref={inputRef} autoFocus placeholder="Capture memory..." value={currentDescription} onChange={e => setCurrentDescription(e.target.value)} onKeyDown={e => e.key === 'Enter' && currentDescription && saveAnnotation()} />
                <button className="pin-btn" onClick={saveAnnotation} disabled={saving || !currentDescription.trim()}>SAVE</button>
                <button className="cancel-btn" onClick={() => { setSelectionStart(null); setSelectionEnd(null); setEditingId(null); setCurrentDescription(''); }}>Esc</button>
              </div>
            )}
          </div>
        ) : <div className="welcome-screen"><h2>Select a Clip</h2></div>}
      </main>

      {zoomIndex !== null && (
        <div className="zoom-overlay" onClick={() => setZoomIndex(null)}>
          <img src={frames[zoomIndex]} alt="Zoomed" onClick={(e) => e.stopPropagation()} />
          <div className="zoom-nav-hint">{(zoomIndex / frames.length * duration).toFixed(1)}s • ← → Arrows to browse • Click to close</div>
        </div>
      )}
    </div>
  )
}

export default App