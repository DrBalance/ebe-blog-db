/**
 * 江部 블로그 DB — 검색 API
 * Railway Node.js 배포용
 */

const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const Anthropic = require('@anthropic-ai/sdk');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

app.use(cors());
app.use(express.json());

// ─────────────────────────────────────────────
// DB 초기화 (topics, questions 테이블)
// ─────────────────────────────────────────────
async function initTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS topics (
      id SERIAL PRIMARY KEY,
      topic TEXT NOT NULL,
      description TEXT,
      example_titles JSONB DEFAULT '[]',
      related_keywords JSONB DEFAULT '[]',
      is_used BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS questions (
      id SERIAL PRIMARY KEY,
      content TEXT NOT NULL,
      category TEXT DEFAULT '기타',
      is_used BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);
}
// initTables() 는 아래 '스레드 소재 작업실' 영역에서 컬럼 추가와 함께 실행됨


// ─────────────────────────────────────────────
// GET /posts
// query: q, category, year, month, page, limit
// ─────────────────────────────────────────────
app.get('/posts', async (req, res) => {
  try {
    const {
      q,
      category,
      year,
      month,
      page = 1,
      limit = 20,
    } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const conditions = [];
    const params = [];
    let pi = 1;

    if (q) {
      conditions.push(`(
        to_tsvector('simple', coalesce(title_ko,'') || ' ' || coalesce(content_ko,''))
          @@ plainto_tsquery('simple', $${pi})
        OR title_ja ILIKE $${pi + 1}
        OR content_ja ILIKE $${pi + 1}
      )`);
      params.push(q, `%${q}%`);
      pi += 2;
    }

    if (category) {
      conditions.push(`category = $${pi}`);
      params.push(category);
      pi++;
    }

    if (year) {
      conditions.push(`published_at LIKE $${pi}`);
      params.push(`${year}%`);
      pi++;
    }

    if (month) {
      conditions.push(`published_at LIKE $${pi}`);
      params.push(`%/${month}/%`);
      pi++;
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countResult = await pool.query(`SELECT COUNT(*) FROM posts ${where}`, params);
    const total = parseInt(countResult.rows[0].count);

    const result = await pool.query(
      `SELECT
        id, url, title_ja, title_ko,
        LEFT(content_ko, 200) AS summary_ko,
        LEFT(content_ja, 200) AS summary_ja,
        published_at, category,
        (SELECT COUNT(*) FROM comments WHERE post_id = posts.id) AS comment_count
       FROM posts
       ${where}
       ORDER BY published_at DESC
       LIMIT $${pi} OFFSET $${pi + 1}`,
      [...params, parseInt(limit), offset]
    );

    res.json({ total, page: parseInt(page), limit: parseInt(limit), posts: result.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// GET /posts/:id — 상세 (댓글 포함)
// ─────────────────────────────────────────────
app.get('/posts/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const postResult = await pool.query('SELECT * FROM posts WHERE id = $1', [id]);
    if (!postResult.rows.length) return res.status(404).json({ error: '포스트를 찾을 수 없습니다' });

    const commentsResult = await pool.query(
      'SELECT * FROM comments WHERE post_id = $1 ORDER BY comment_no',
      [id]
    );
    res.json({ post: postResult.rows[0], comments: commentsResult.rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// GET /categories
// ─────────────────────────────────────────────
app.get('/categories', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT category, COUNT(*) as count
      FROM posts
      WHERE category IS NOT NULL AND category != ''
      GROUP BY category
      ORDER BY count DESC
    `);
    res.json(result.rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// GET /stats
// ─────────────────────────────────────────────
app.get('/stats', async (req, res) => {
  try {
    const posts = await pool.query('SELECT COUNT(*) FROM posts');
    const comments = await pool.query('SELECT COUNT(*) FROM comments');
    const doctor = await pool.query('SELECT COUNT(*) FROM comments WHERE is_doctor_reply = TRUE');
    const latest = await pool.query('SELECT published_at FROM posts ORDER BY published_at DESC LIMIT 1');
    res.json({
      total_posts: parseInt(posts.rows[0].count),
      total_comments: parseInt(comments.rows[0].count),
      doctor_replies: parseInt(doctor.rows[0].count),
      latest_post: latest.rows[0]?.published_at,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// GET /analyze — YouTube 주제 AI 분석 (레거시 호환)
// ─────────────────────────────────────────────
app.get('/analyze', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT title_ko, category FROM posts
      WHERE content_ko != '' AND title_ko != ''
      ORDER BY RANDOM() LIMIT 80
    `);
    const postList = result.rows
      .map(p => `${p.title_ko} [${p.category || '미분류'}]`)
      .join('\n');

    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 8000,
      messages: [{
        role: 'user',
        content: `다음은 당질제한 의사 에베 코지의 블로그 포스트 제목 목록입니다.
이를 바탕으로 한국 YouTube 채널의 당질제한 콘텐츠 주제 8개를 분석해주세요.

반드시 순수 JSON 배열만 출력하세요. 마크다운, 코드블록, 설명 텍스트 없이 JSON만:
[{"topic":"주제명","description":"설명","example_titles":["제목1","제목2","제목3","제목4","제목5"],"related_keywords":["키워드1","키워드2","키워드3"]}]

포스트 제목:
${postList}`
      }]
    });

    const raw = message.content[0].text.trim()
      .replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '');

    let topics;
    try { topics = JSON.parse(raw); }
    catch {
      const match = raw.match(/\[[\s\S]*\]/);
      if (!match) throw new Error('AI 응답에서 JSON 배열을 찾을 수 없습니다');
      topics = JSON.parse(match[0]);
    }

    if (!Array.isArray(topics)) throw new Error('AI 응답이 배열 형식이 아닙니다');
    res.json(topics);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// GET /topics — 저장된 주제문 목록
// query: is_used, keyword, page, limit
// ─────────────────────────────────────────────
app.get('/topics', async (req, res) => {
  try {
    const { is_used, keyword, page = 1, limit = 50 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    const conditions = [];
    const params = [];
    let pi = 1;

    if (is_used !== undefined) {
      conditions.push(`is_used = $${pi}`);
      params.push(is_used === 'true');
      pi++;
    }
    if (keyword) {
      conditions.push(`(topic ILIKE $${pi} OR description ILIKE $${pi})`);
      params.push(`%${keyword}%`);
      pi++;
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countResult = await pool.query(`SELECT COUNT(*) FROM topics ${where}`, params);
    const result = await pool.query(
      `SELECT * FROM topics ${where} ORDER BY created_at DESC LIMIT $${pi} OFFSET $${pi + 1}`,
      [...params, parseInt(limit), offset]
    );
    res.json({ total: parseInt(countResult.rows[0].count), topics: result.rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// GET /questions — 저장된 환자질문 목록
// query: is_used, category, page, limit
// ─────────────────────────────────────────────
app.get('/questions', async (req, res) => {
  try {
    const { is_used, category, page = 1, limit = 50 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    const conditions = [];
    const params = [];
    let pi = 1;

    if (is_used !== undefined) {
      conditions.push(`is_used = $${pi}`);
      params.push(is_used === 'true');
      pi++;
    }
    if (category) {
      conditions.push(`category = $${pi}`);
      params.push(category);
      pi++;
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countResult = await pool.query(`SELECT COUNT(*) FROM questions ${where}`, params);
    const result = await pool.query(
      `SELECT * FROM questions ${where} ORDER BY created_at DESC LIMIT $${pi} OFFSET $${pi + 1}`,
      [...params, parseInt(limit), offset]
    );
    res.json({ total: parseInt(countResult.rows[0].count), questions: result.rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// POST /topics/mark-used
// body: { ids: number[], used: boolean }
// ─────────────────────────────────────────────
app.post('/topics/mark-used', async (req, res) => {
  try {
    const { ids, used } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'ids 배열 필요' });
    await pool.query(`UPDATE topics SET is_used = $1 WHERE id = ANY($2::int[])`, [used !== false, ids]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// POST /questions/mark-used
// body: { ids: number[], used: boolean }
// ─────────────────────────────────────────────
app.post('/questions/mark-used', async (req, res) => {
  try {
    const { ids, used } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'ids 배열 필요' });
    await pool.query(`UPDATE questions SET is_used = $1 WHERE id = ANY($2::int[])`, [used !== false, ids]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// POST /analyze-topics — 배치 분석 안내
// 실제 분석은 crawler/analyze_topics.py가 담당
// ─────────────────────────────────────────────
app.post('/analyze-topics', async (req, res) => {
  try {
    const countResult = await pool.query(`
      SELECT COUNT(*) FROM posts
      WHERE content_ko != '' AND title_ko != ''
        AND NOT EXISTS (SELECT 1 FROM topics t WHERE t.post_id = posts.id)
    `);
    const remaining = parseInt(countResult.rows[0].count);
    const totalResult = await pool.query('SELECT COUNT(*) FROM topics');
    const totalSaved = parseInt(totalResult.rows[0].count);

    res.json({
      message: 'analyze_topics.py를 백그라운드로 실행해주세요.',
      command: 'nohup python -u analyze_topics.py > topics.log 2>&1 &',
      remaining_posts: remaining,
      topics_saved: totalSaved,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// POST /analyze-questions — 배치 분석 안내
// 실제 분석은 crawler/analyze_questions.py가 담당
// ─────────────────────────────────────────────
app.post('/analyze-questions', async (req, res) => {
  try {
    const countResult = await pool.query(`
      SELECT COUNT(*) FROM comments
      WHERE is_doctor_reply = FALSE
        AND questions_analyzed = FALSE
        AND content_ko IS NOT NULL
        AND length(content_ko) > 15
    `).catch(() => ({ rows: [{ count: '?' }] }));
    const remaining = countResult.rows[0].count;
    const totalResult = await pool.query('SELECT COUNT(*) FROM questions');
    const totalSaved = parseInt(totalResult.rows[0].count);

    res.json({
      message: 'analyze_questions.py를 백그라운드로 실행해주세요.',
      command: 'nohup python -u analyze_questions.py > questions.log 2>&1 &',
      remaining_comments: remaining,
      questions_saved: totalSaved,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});


// ─────────────────────────────────────────────
// POST /chat — Anthropic API 프록시
// body: { messages, system }
// ─────────────────────────────────────────────
app.post('/chat', async (req, res) => {
  try {
    const { messages, system } = req.body;
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages 배열이 필요합니다' });
    }
    const response = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2048,
      ...(system && { system }),
      messages,
    });
    res.json({ content: response.content[0].text });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});


// ═════════════════════════════════════════════
// 스레드 소재 작업실
// 소재(주제문) → 원본 포스트 → 근거 부분 → 샘플 스레드글
// ═════════════════════════════════════════════
const AI_MODEL = 'claude-sonnet-4-6';

async function initThreadsColumns() {
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS post_id INTEGER`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS evidence_ko TEXT`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS evidence_reason TEXT`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS thread_draft TEXT`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS draft_updated_at TIMESTAMP`);
  // 원장님이 스레드 글로 썼는지 + 원장님이 쓴/고친 글
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS written BOOLEAN DEFAULT FALSE`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS written_at TIMESTAMP`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS my_post TEXT`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS my_post_updated_at TIMESTAMP`);
  // 원장님 글에 대한 Claude 코멘트·수정본, 최종 스크립트
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS feedback_comment TEXT`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS feedback_revised TEXT`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS feedback_at TIMESTAMP`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS final_post TEXT`);
  await pool.query(`ALTER TABLE topics ADD COLUMN IF NOT EXISTS final_post_updated_at TIMESTAMP`);
}
initTables().then(initThreadsColumns).catch(console.error);

// topics.post_id 는 INTEGER, posts.id 는 TEXT → 텍스트로 맞춰서 조인
const TOPIC_POST_JOIN = `JOIN posts p ON p.id = t.post_id::text`;

function parseJsonLoose(text) {
  const raw = text.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '');
  try { return JSON.parse(raw); } catch {}
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI 응답에서 JSON을 찾을 수 없습니다');
  return JSON.parse(m[0]);
}

// AI가 돌려준 인용문을 본문 속 실제 문장으로 맞춤 (공백 차이 허용)
function locateQuote(content, quote) {
  if (!content || !quote) return null;
  const q = quote.trim().replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '');
  if (!q) return null;
  if (content.includes(q)) return q;
  // 공백 무시 매칭
  const esc = q.replace(/\s+/g, '').split('').map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  try {
    const re = new RegExp(esc.join('\\s*'));
    const m = content.match(re);
    if (m) return m[0];
  } catch {}
  // 앞부분 20자로 시작 위치를 찾고 원래 길이만큼 잘라냄
  const head = q.slice(0, 20);
  const idx = content.indexOf(head);
  if (idx >= 0) return content.slice(idx, idx + q.length);
  return null;
}

// ─────────────────────────────────────────────
// GET /threads/topics — 원본 포스트가 연결된 소재 목록
// query: q (소재·키워드·포스트 제목 검색), status (all|fresh|drafted|written), page, limit
// ─────────────────────────────────────────────
app.get('/threads/topics', async (req, res) => {
  try {
    const { q, status = 'all', page = 1, limit = 30 } = req.query;
    const lim = Math.min(parseInt(limit) || 30, 100);
    const offset = (Math.max(parseInt(page) || 1, 1) - 1) * lim;
    const conditions = ['t.post_id IS NOT NULL'];
    const params = [];
    let pi = 1;

    if (q) {
      conditions.push(`(t.topic ILIKE $${pi} OR t.related_keywords::text ILIKE $${pi} OR p.title_ko ILIKE $${pi})`);
      params.push(`%${q}%`);
      pi++;
    }
    if (status === 'fresh') conditions.push('COALESCE(t.written, FALSE) = FALSE');
    if (status === 'drafted') conditions.push('(t.thread_draft IS NOT NULL OR t.my_post IS NOT NULL OR t.final_post IS NOT NULL)');
    if (status === 'written') conditions.push('t.written = TRUE');

    const where = `WHERE ${conditions.join(' AND ')}`;
    const countResult = await pool.query(`SELECT COUNT(*) FROM topics t ${TOPIC_POST_JOIN} ${where}`, params);
    const result = await pool.query(
      `SELECT t.id, t.topic, t.related_keywords, t.is_used,
              COALESCE(t.written, FALSE) AS written,
              (t.evidence_ko IS NOT NULL) AS has_evidence,
              (t.thread_draft IS NOT NULL) AS has_draft,
              (t.my_post IS NOT NULL) AS has_my_post,
              (t.final_post IS NOT NULL) AS has_final,
              p.id AS post_id, p.title_ko AS post_title, p.published_at
       FROM topics t ${TOPIC_POST_JOIN}
       ${where}
       ORDER BY p.published_at DESC, t.id
       LIMIT $${pi} OFFSET $${pi + 1}`,
      [...params, lim, offset]
    );
    res.json({ total: parseInt(countResult.rows[0].count), topics: result.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────
// GET /threads/topics/:id — 소재 + 원본 포스트 전문 + 박사 답변
// ─────────────────────────────────────────────
app.get('/threads/topics/:id', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT t.*, p.id AS post_id, p.url, p.title_ko, p.title_ja, p.content_ko, p.content_ja,
              p.published_at, p.category
       FROM topics t ${TOPIC_POST_JOIN}
       WHERE t.id = $1`,
      [req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: '소재를 찾을 수 없습니다' });
    const row = r.rows[0];
    const doctor = await pool.query(
      `SELECT id, author, content_ko, content_ja, posted_at FROM comments
       WHERE post_id = $1 AND is_doctor_reply = TRUE ORDER BY comment_no`,
      [row.post_id]
    );
    res.json({ topic: row, doctor_replies: doctor.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────
// POST /threads/topics/:id/evidence — 이 소재를 뽑은 근거 부분 찾기
// body: { force?: boolean }  (저장된 결과가 있으면 그대로 돌려줌)
// ─────────────────────────────────────────────
app.post('/threads/topics/:id/evidence', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT t.id, t.topic, t.evidence_ko, t.evidence_reason, p.title_ko, p.content_ko
       FROM topics t ${TOPIC_POST_JOIN} WHERE t.id = $1`,
      [req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: '소재를 찾을 수 없습니다' });
    const t = r.rows[0];
    if (t.evidence_ko && !req.body?.force) {
      return res.json({ evidence_ko: t.evidence_ko, evidence_reason: t.evidence_reason, cached: true });
    }
    const content = (t.content_ko || '').slice(0, 12000);
    if (!content.trim()) return res.status(400).json({ error: '포스트 본문이 비어 있습니다' });

    const message = await anthropic.messages.create({
      model: AI_MODEL,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: `아래는 당질제한 의사 에베 코지 블로그 포스트(한국어 번역)와, 이 포스트에서 뽑은 콘텐츠 소재입니다.
이 소재의 근거가 된 본문 부분을 찾아주세요.

규칙:
- "quote"에는 본문에서 그대로 복사한 연속된 문장 1~4개를 넣으세요. 한 글자도 바꾸거나 요약하지 마세요.
- "reason"에는 이 부분이 왜 흥미로운 소재가 되는지 한국어 1~2문장으로 쓰세요.
- 순수 JSON만 출력: {"quote":"...","reason":"..."}

소재: ${t.topic}
포스트 제목: ${t.title_ko}
본문:
${content}`,
      }],
    });

    const parsed = parseJsonLoose(message.content[0].text);
    const located = locateQuote(t.content_ko, parsed.quote) || (parsed.quote || '').trim();
    if (!located) throw new Error('근거 부분을 찾지 못했습니다');

    await pool.query(
      `UPDATE topics SET evidence_ko = $1, evidence_reason = $2 WHERE id = $3`,
      [located, parsed.reason || '', t.id]
    );
    res.json({ evidence_ko: located, evidence_reason: parsed.reason || '', cached: false });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────
// POST /threads/topics/:id/draft — 샘플 스레드글 작성
// body: { force?: boolean, direction?: string }  direction = 원장님이 주는 방향 메모
// ─────────────────────────────────────────────
app.post('/threads/topics/:id/draft', async (req, res) => {
  try {
    const { force, direction } = req.body || {};
    const r = await pool.query(
      `SELECT t.id, t.topic, t.evidence_ko, t.evidence_reason, t.thread_draft,
              p.title_ko, p.content_ko
       FROM topics t ${TOPIC_POST_JOIN} WHERE t.id = $1`,
      [req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: '소재를 찾을 수 없습니다' });
    const t = r.rows[0];
    if (t.thread_draft && !force && !direction) {
      return res.json({ thread_draft: t.thread_draft, cached: true });
    }

    const message = await anthropic.messages.create({
      model: AI_MODEL,
      max_tokens: 1500,
      system: `당신은 한국어 스레드(Threads) 글을 쓰는 작가입니다. 글쓴이는 당질제한을 오래 공부한 한의사이고, 일본의 당질제한 의사 에베 코지 선생의 블로그를 참고합니다.

스레드 글 원칙:
- 텐션이 가장 중요합니다. 첫 줄에서 독자가 멈추게 만드세요: 상식을 뒤집는 사실, 구체적인 숫자, 독자가 겪는 장면, 질문 중 하나로 시작합니다.
- 첫 줄 다음부터는 긴장을 풀지 말고 한 줄씩 끌고 가서, 마지막에 생각이 남는 한 문장으로 끝냅니다.
- 공백 포함 500자 이내. 짧은 문장, 줄바꿈을 자주. 해시태그·이모지 남발 금지(쓰더라도 0~1개).
- 근거로 주어진 내용 밖의 사실이나 수치를 지어내지 마세요. 에베 선생의 견해를 쓸 때는 "에베 코지 선생은 ~라고 말합니다"처럼 출처를 밝힙니다.
- 진단이나 치료를 단정하지 말고, 일반 정보로 씁니다.
- 말투는 차분하고 단단한 1인칭 존댓말 또는 평어 중 자연스러운 쪽을 고르되 한 글 안에서는 통일합니다.
- 글 본문만 출력하세요. 제목, 설명, 따옴표 없이.`,
      messages: [{
        role: 'user',
        content: `소재: ${t.topic}
${t.evidence_ko ? `\n근거 부분(포스트 본문 인용):\n${t.evidence_ko}\n` : ''}${t.evidence_reason ? `\n이 소재가 흥미로운 이유: ${t.evidence_reason}\n` : ''}
포스트 제목: ${t.title_ko}
포스트 본문(참고용 앞부분):
${(t.content_ko || '').slice(0, 4000)}
${direction ? `\n글쓴이의 방향 메모(반영하세요): ${direction}` : ''}

이 소재로 샘플 스레드글 하나를 써주세요.`,
      }],
    });

    const draft = message.content[0].text.trim();
    await pool.query(
      `UPDATE topics SET thread_draft = $1, draft_updated_at = NOW() WHERE id = $2`,
      [draft, t.id]
    );
    res.json({ thread_draft: draft, cached: false });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────
// POST /threads/topics/:id/written — 스레드 글로 썼는지 체크
// body: { written: boolean }
// ─────────────────────────────────────────────
app.post('/threads/topics/:id/written', async (req, res) => {
  try {
    const written = req.body?.written !== false;
    const r = await pool.query(
      `UPDATE topics SET written = $1, written_at = CASE WHEN $1 THEN NOW() ELSE NULL END
       WHERE id = $2 RETURNING id, written, written_at`,
      [written, req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: '소재를 찾을 수 없습니다' });
    res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────
// PUT /threads/topics/:id/my-post — 원장님이 쓴(고친) 스레드 글 저장
// body: { text: string }  (빈 문자열이면 삭제)
// ─────────────────────────────────────────────
app.put('/threads/topics/:id/my-post', async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const value = text.trim() ? text : null;
    const r = await pool.query(
      `UPDATE topics SET my_post = $1, my_post_updated_at = CASE WHEN $1::text IS NULL THEN NULL ELSE NOW() END
       WHERE id = $2 RETURNING id, my_post, my_post_updated_at`,
      [value, req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: '소재를 찾을 수 없습니다' });
    res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────
// POST /threads/topics/:id/feedback — 원장님 글에 대한 코멘트 + 수정본
// body: { text: string }  (보낸 글은 my_post 로도 저장)
// ─────────────────────────────────────────────
app.post('/threads/topics/:id/feedback', async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    if (!text.trim()) return res.status(400).json({ error: '코멘트를 받을 글이 비어 있습니다' });

    const r = await pool.query(
      `SELECT t.id, t.topic, t.evidence_ko, p.title_ko, p.content_ko
       FROM topics t ${TOPIC_POST_JOIN} WHERE t.id = $1`,
      [req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: '소재를 찾을 수 없습니다' });
    const t = r.rows[0];

    const message = await anthropic.messages.create({
      model: AI_MODEL,
      max_tokens: 2000,
      system: `당신은 한국어 스레드(Threads) 글을 함께 다듬는 편집자입니다. 글쓴이는 당질제한을 오래 공부한 한의사이고, 일본의 당질제한 의사 에베 코지 선생의 블로그를 참고해 글을 씁니다.

글쓴이는 글의 텐션을 가장 중요하게 여깁니다. 같은 내용도 텐션이 있어야 독자가 빠져든다고 생각합니다.

할 일:
1. comment: 글쓴이의 글에 대한 코멘트를 한국어 존댓말로 3~5개 항목으로 씁니다. 각 항목은 "- "로 시작하는 한두 문장입니다.
   - 첫 줄이 독자를 멈추게 하는지, 중간에 긴장이 풀리는 곳은 어디인지, 마지막 문장이 생각을 남기는지 봅니다.
   - 근거(에베 선생 블로그 내용)와 어긋나거나 과장된 표현, 진단·치료를 단정하는 표현이 있으면 짚습니다.
   - 잘된 점도 한 가지는 구체적으로 말합니다.
2. revised: 코멘트를 반영해 고친 글. 글쓴이의 생각, 경험, 말투, 주장은 그대로 살리고, 표현과 흐름만 다듬습니다. 공백 포함 500자 이내. 근거 밖의 사실이나 수치를 새로 만들지 않습니다.

순수 JSON만 출력: {"comment":"...","revised":"..."}`,
      messages: [{
        role: 'user',
        content: `소재: ${t.topic}
${t.evidence_ko ? `\n근거 부분(포스트 본문 인용):\n${t.evidence_ko}\n` : ''}
포스트 제목: ${t.title_ko}
포스트 본문(참고용 앞부분):
${(t.content_ko || '').slice(0, 3000)}

글쓴이가 쓴 글:
${text}`,
      }],
    });

    const parsed = parseJsonLoose(message.content[0].text);
    const comment = String(parsed.comment || '').trim();
    const revised = String(parsed.revised || '').trim();
    if (!comment && !revised) throw new Error('코멘트를 받지 못했습니다');

    const saved = await pool.query(
      `UPDATE topics SET my_post = $1, my_post_updated_at = NOW(),
              feedback_comment = $2, feedback_revised = $3, feedback_at = NOW()
       WHERE id = $4 RETURNING my_post, my_post_updated_at, feedback_comment, feedback_revised, feedback_at`,
      [text, comment, revised, t.id]
    );
    res.json(saved.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────
// PUT /threads/topics/:id/final — 최종 스크립트 저장
// body: { text: string }  (빈 문자열이면 삭제)
// ─────────────────────────────────────────────
app.put('/threads/topics/:id/final', async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const value = text.trim() ? text : null;
    const r = await pool.query(
      `UPDATE topics SET final_post = $1, final_post_updated_at = CASE WHEN $1::text IS NULL THEN NULL ELSE NOW() END
       WHERE id = $2 RETURNING id, final_post, final_post_updated_at`,
      [value, req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: '소재를 찾을 수 없습니다' });
    res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});


const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 API 서버 실행 중: http://localhost:${PORT}`));
