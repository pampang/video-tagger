import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import ffmpeg from 'fluent-ffmpeg';
import { fileURLToPath } from 'url';
import util from 'util';
import { exec } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const execPromise = util.promisify(exec);

const app = express();
const port = 3001;

app.use(cors());
app.use(express.json());

const cacheDir = path.join(__dirname, 'cache');
if (!fs.existsSync(cacheDir)) {
  fs.mkdirSync(cacheDir);
}
app.use('/cache', express.static(cacheDir));

const ffprobe = util.promisify(ffmpeg.ffprobe);

app.get('/api/scan', async (req, res) => {
  const dirPath = req.query.path as string;
  if (!dirPath) return res.status(400).json({ error: 'Missing path' });

  try {
    const files = fs.readdirSync(dirPath, { withFileTypes: true });
    
    const result = {
      path: dirPath,
      directories: files.filter(f => f.isDirectory() && !f.name.startsWith('.')).map(f => f.name),
      videos: files.filter(f => f.isFile() && f.name.toLowerCase().endsWith('.mp4')).map(f => {
        const base = path.basename(f.name, path.extname(f.name));
        const jsonExists = fs.existsSync(path.join(dirPath, `${base}.json`));
        return {
          name: f.name,
          path: path.join(dirPath, f.name),
          annotated: jsonExists
        };
      })
    };
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/storyboard', async (req, res) => {
  const { videoPath } = req.body;
  if (!videoPath) return res.status(400).json({ error: 'Missing videoPath' });

  const videoName = path.basename(videoPath, path.extname(videoPath));
  const outputDir = path.join(cacheDir, videoName);

  try {
    const metadata = await ffprobe(videoPath);
    const duration = metadata.format.duration || 0;
    
    // 动态计算帧数：每 1.5 秒抽一帧，最少 15 帧，最多 60 帧
    const frameCount = Math.min(60, Math.max(15, Math.floor(duration / 1.5)));

    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir);
      const lrfPath = videoPath.replace(/\.[^.]+$/, '.LRF');
      const sourcePath = fs.existsSync(lrfPath) ? lrfPath : videoPath;

      await new Promise((resolve, reject) => {
        ffmpeg(sourcePath)
          .on('end', resolve)
          .on('error', reject)
          .screenshots({
            count: frameCount,
            folder: outputDir,
            filename: 'frame-%i.jpg',
            size: '320x?'
          });
      });
    }

    const frames = fs.readdirSync(outputDir)
      .filter(f => f.endsWith('.jpg'))
      .sort((a, b) => {
        const numA = parseInt(a.match(/\d+/)?.[0] || '0');
        const numB = parseInt(b.match(/\d+/)?.[0] || '0');
        return numA - numB;
      })
      .map(f => `/cache/${videoName}/${f}`);

    res.json({ frames, duration });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/annotation', (req, res) => {
  const videoPath = req.query.videoPath as string;
  const jsonPath = videoPath.replace(/\.[^.]+$/, '.json');
  if (fs.existsSync(jsonPath)) {
    res.json(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
  } else {
    res.json({ annotations: [] });
  }
});

app.post('/api/annotate', async (req, res) => {
  const { videoPath, annotations } = req.body;
  const jsonPath = videoPath.replace(/\.[^.]+$/, '.json');
  try {
    const data = {
      version: '1.0',
      original_file: path.basename(videoPath),
      annotations
    };
    fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// 调用系统播放器播放
app.post('/api/play', (req, res) => {
  const { videoPath } = req.body;
  const command = process.platform === 'darwin' ? `open "${videoPath}"` : `start "" "${videoPath}"`;
  exec(command, (err) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

// 导出高亮片段
app.post('/api/export', async (req, res) => {
  const { videoPath, start, end, id } = req.body;
  const ext = path.extname(videoPath);
  const base = videoPath.replace(ext, '');
  const outputPath = `${base}_slice_${id.slice(-4)}${ext}`;

  ffmpeg(videoPath)
    .setStartTime(start)
    .setDuration(end - start)
    .output(outputPath)
    .videoCodec('copy')
    .audioCodec('copy')
    .on('end', () => res.json({ success: true, path: outputPath }))
    .on('error', (err) => res.status(500).json({ error: err.message }))
    .run();
});

// 彻底删除视频及关联文件
app.post('/api/discard', async (req, res) => {
  const { videoPath } = req.body;
  if (!videoPath) return res.status(400).json({ error: 'Missing videoPath' });

  const dir = path.dirname(videoPath);
  const fileName = path.basename(videoPath);
  const baseName = path.basename(fileName, path.extname(fileName));

  try {
    // 要删除的文件列表
    const filesToDelete = [
      videoPath,                                      // MP4
      path.join(dir, baseName + '.LRF'),             // LRF
      path.join(dir, baseName + '.json')              // JSON
    ];

    filesToDelete.forEach(p => {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    });
    
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('*', (req, res) => {
  const indexPath = path.join(__dirname, '../client/dist/index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send('Not Found');
  }
});

app.listen(port, () => console.log(`Server at http://localhost:${port}`));