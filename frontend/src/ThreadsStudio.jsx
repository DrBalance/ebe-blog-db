import { useState, useEffect, useCallback, useRef } from "react";

const API = import.meta.env.VITE_API_URL || "http://localhost:3000";
const THREADS_LIMIT = 500;
const PAGE_SIZE = 30;

const STATUS_FILTERS = [
  { key: "all", label: "전체" },
  { key: "fresh", label: "아직 안 쓴 소재" },
  { key: "drafted", label: "초안 있음" },
  { key: "written", label: "글 씀" },
];

async function setWritten(topicId, written) {
  const r = await fetch(`${API}/threads/topics/${topicId}/written`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ written }),
  });
  const d = await r.json();
  if (!r.ok || d.error) throw new Error(d.error || "저장 실패");
  return d;
}

const fmtTime = (ts) => {
  if (!ts) return "";
  const d = new Date(ts);
  return isNaN(d) ? "" : d.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

const useDebounce = (value, delay = 400) => {
  const [d, setD] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setD(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return d;
};

const useIsNarrow = (width = 860) => {
  const [narrow, setNarrow] = useState(() => window.innerWidth < width);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < width);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [width]);
  return narrow;
};

async function postJson(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const d = await r.json();
  if (!r.ok || d.error) throw new Error(d.error || `요청 실패 (${r.status})`);
  return d;
}

// 본문 속 근거 부분을 형광펜으로 표시
function HighlightedContent({ content, quote, markRef }) {
  if (!content) return null;
  const idx = quote ? content.indexOf(quote) : -1;
  if (idx < 0) return <>{content}</>;
  return (
    <>
      {content.slice(0, idx)}
      <mark ref={markRef} style={{ background: "#ffe58f", padding: "2px 0", borderRadius: 3, boxShadow: "0 0 0 2px #ffe58f" }}>
        {content.slice(idx, idx + quote.length)}
      </mark>
      {content.slice(idx + quote.length)}
    </>
  );
}

function SectionTitle({ num, children, right }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
      <span style={{
        width: 22, height: 22, borderRadius: 11, background: "#1a2340", color: "#fff",
        fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center",
      }}>{num}</span>
      <span style={{ fontSize: 15, fontWeight: 700, color: "#1a1a1a" }}>{children}</span>
      {right && <span style={{ marginLeft: "auto" }}>{right}</span>}
    </div>
  );
}

const btn = (bg, color = "#fff", disabled = false) => ({
  padding: "8px 14px", borderRadius: 8, border: bg === "#fff" ? "1px solid #ddd" : "none",
  background: disabled ? "#e8e8e8" : bg, color: disabled ? "#999" : color,
  fontSize: 13, fontWeight: 600, cursor: disabled ? "not-allowed" : "pointer",
});

// ─── 오른쪽: 소재 상세 ───────────────────────────
function TopicWorkspace({ topicId, onChanged, onBack, listWritten }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [evidence, setEvidence] = useState(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState("");
  const [draft, setDraft] = useState("");
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [direction, setDirection] = useState("");
  const [copied, setCopied] = useState(false);
  const [showJa, setShowJa] = useState(false);
  const [myPost, setMyPost] = useState("");
  const [savedPost, setSavedPost] = useState("");
  const [savedAt, setSavedAt] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [feedback, setFeedback] = useState(null); // { comment, revised, at }
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [finalPost, setFinalPost] = useState("");
  const [savedFinal, setSavedFinal] = useState("");
  const [finalSavedAt, setFinalSavedAt] = useState(null);
  const [finalSaving, setFinalSaving] = useState(false);
  const [finalError, setFinalError] = useState("");
  const [revisedCopied, setRevisedCopied] = useState(false);
  const markRef = useRef(null);

  const findEvidence = useCallback(async (force = false) => {
    setEvidenceLoading(true);
    setEvidenceError("");
    try {
      const d = await postJson(`${API}/threads/topics/${topicId}/evidence`, { force });
      setEvidence({ quote: d.evidence_ko, reason: d.evidence_reason });
      if (!d.cached) onChanged?.();
    } catch (e) {
      setEvidenceError(e.message);
    }
    setEvidenceLoading(false);
  }, [topicId, onChanged]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setData(null);
    setEvidence(null);
    setEvidenceError("");
    setDraft("");
    setDraftError("");
    setDirection("");
    setShowJa(false);
    setMyPost("");
    setSavedPost("");
    setSavedAt(null);
    setSaveError("");
    setFeedback(null);
    setFeedbackError("");
    setFinalPost("");
    setSavedFinal("");
    setFinalSavedAt(null);
    setFinalError("");
    fetch(`${API}/threads/topics/${topicId}`)
      .then(r => r.json())
      .then(d => {
        if (!alive) return;
        setData(d);
        setLoading(false);
        const t = d.topic;
        if (t?.thread_draft) setDraft(t.thread_draft);
        if (t?.my_post) { setMyPost(t.my_post); setSavedPost(t.my_post); setSavedAt(t.my_post_updated_at); }
        if (t?.feedback_comment || t?.feedback_revised) setFeedback({ comment: t.feedback_comment, revised: t.feedback_revised, at: t.feedback_at });
        if (t?.final_post) { setFinalPost(t.final_post); setSavedFinal(t.final_post); setFinalSavedAt(t.final_post_updated_at); }
        if (t?.evidence_ko) setEvidence({ quote: t.evidence_ko, reason: t.evidence_reason });
        else if (t) findEvidence(false); // 근거가 없으면 바로 찾기
      })
      .catch(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [topicId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 목록에서 체크를 바꾸면 오른쪽 화면에도 반영
  useEffect(() => {
    if (listWritten === undefined) return;
    setData(d => (d?.topic && !!d.topic.written !== !!listWritten) ? { ...d, topic: { ...d.topic, written: listWritten } } : d);
  }, [listWritten]);

  // 근거 부분으로 스크롤
  useEffect(() => {
    if (evidence?.quote && markRef.current) {
      markRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [evidence]);

  const writeDraft = async (force) => {
    setDraftLoading(true);
    setDraftError("");
    try {
      const d = await postJson(`${API}/threads/topics/${topicId}/draft`, {
        force, ...(direction.trim() && { direction: direction.trim() }),
      });
      setDraft(d.thread_draft);
      onChanged?.();
    } catch (e) {
      setDraftError(e.message);
    }
    setDraftLoading(false);
  };

  const copyDraft = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      alert("복사하지 못했습니다. 글을 직접 선택해서 복사해 주세요.");
    }
  };

  const toggleWritten = async () => {
    const written = !data.topic.written;
    try {
      await setWritten(data.topic.id, written);
      setData(d => ({ ...d, topic: { ...d.topic, written } }));
      onChanged?.();
    } catch (e) {
      alert("체크를 저장하지 못했습니다: " + e.message);
    }
  };

  const saveMyPost = async () => {
    setSaving(true);
    setSaveError("");
    try {
      const r = await fetch(`${API}/threads/topics/${topicId}/my-post`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: myPost }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || "저장 실패");
      setSavedPost(d.my_post || "");
      setSavedAt(d.my_post_updated_at);
      onChanged?.();
    } catch (e) {
      setSaveError(e.message);
    }
    setSaving(false);
  };

  const requestFeedback = async () => {
    if (!myPost.trim()) return;
    setFeedbackLoading(true);
    setFeedbackError("");
    try {
      const d = await postJson(`${API}/threads/topics/${topicId}/feedback`, { text: myPost });
      setFeedback({ comment: d.feedback_comment, revised: d.feedback_revised, at: d.feedback_at });
      setSavedPost(d.my_post || "");
      setSavedAt(d.my_post_updated_at);
      onChanged?.();
    } catch (e) {
      setFeedbackError(e.message);
    }
    setFeedbackLoading(false);
  };

  const saveFinal = async () => {
    setFinalSaving(true);
    setFinalError("");
    try {
      const r = await fetch(`${API}/threads/topics/${topicId}/final`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: finalPost }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || "저장 실패");
      setSavedFinal(d.final_post || "");
      setFinalSavedAt(d.final_post_updated_at);
      onChanged?.();
    } catch (e) {
      setFinalError(e.message);
    }
    setFinalSaving(false);
  };

  const pullIntoFinal = (text) => {
    if (!text) return;
    if (finalPost.trim() && finalPost !== text && !window.confirm("최종 스크립트 칸의 글을 바꿀까요?")) return;
    setFinalPost(text);
  };

  if (loading) return <div style={{ padding: 60, textAlign: "center", color: "#aaa" }}>불러오는 중...</div>;
  if (!data?.topic) return <div style={{ padding: 60, textAlign: "center", color: "#aaa" }}>소재를 불러오지 못했습니다</div>;

  const t = data.topic;
  const keywords = Array.isArray(t.related_keywords) ? t.related_keywords : [];
  const count = [...draft].length;
  const over = count > THREADS_LIMIT;

  return (
    <div style={{ padding: "18px 22px" }}>
      {onBack && (
        <button onClick={onBack} style={{ ...btn("#fff", "#333"), marginBottom: 14 }}>← 소재 목록</button>
      )}

      {/* 소재 */}
      <div style={{ marginBottom: 22 }}>
        <div style={{ fontSize: 12, color: "#8899bb", fontWeight: 700, letterSpacing: 1, marginBottom: 4 }}>소재</div>
        <div style={{ fontSize: 20, fontWeight: 700, color: "#1a1a1a", lineHeight: 1.4 }}>{t.topic}</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
          {keywords.map(k => (
            <span key={k} style={{ padding: "2px 9px", background: "#f0f4ff", color: "#4a6cf7", borderRadius: 10, fontSize: 12 }}>{k}</span>
          ))}
          <label style={{
            marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer",
            padding: "5px 12px", borderRadius: 8, fontSize: 13, fontWeight: 600,
            border: t.written ? "1px solid #52c41a" : "1px solid #ddd",
            background: t.written ? "#f6ffed" : "#fff", color: t.written ? "#389e0d" : "#555",
          }}>
            <input type="checkbox" checked={!!t.written} onChange={toggleWritten} />
            스레드 글로 씀
          </label>
        </div>
      </div>

      {/* ① 원본 포스트 */}
      <div style={{ marginBottom: 22 }}>
        <SectionTitle num="1" right={
          <span style={{ display: "flex", gap: 6 }}>
            <button onClick={() => setShowJa(s => !s)} style={{ ...btn("#fff", "#555"), padding: "4px 10px", fontSize: 12 }}>
              {showJa ? "원문 숨기기" : "일본어 원문"}
            </button>
            <a href={t.url} target="_blank" rel="noopener noreferrer"
              style={{ ...btn("#fff", "#4a6cf7"), padding: "4px 10px", fontSize: 12, textDecoration: "none" }}>
              블로그 ↗
            </a>
          </span>
        }>원본 포스트</SectionTitle>
        <div style={{ fontSize: 15, fontWeight: 600, color: "#333", marginBottom: 4 }}>{t.title_ko}</div>
        <div style={{ fontSize: 12, color: "#999", marginBottom: 10 }}>{t.published_at}{t.category ? ` · ${t.category}` : ""}</div>
        <div style={{
          fontSize: 14, lineHeight: 1.9, color: "#333", whiteSpace: "pre-wrap",
          background: "#fff", border: "1px solid #eee", borderRadius: 10, padding: "16px 18px",
          maxHeight: 420, overflowY: "auto",
        }}>
          <HighlightedContent content={t.content_ko} quote={evidence?.quote} markRef={markRef} />
          {showJa && (
            <div style={{ marginTop: 18, paddingTop: 14, borderTop: "2px solid #f0f0f0", color: "#666", fontFamily: "serif" }}>
              {t.content_ja}
            </div>
          )}
        </div>
        {data.doctor_replies?.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary style={{ cursor: "pointer", fontSize: 13, color: "#1a5fa8", fontWeight: 600 }}>
              👨‍⚕️ 이 포스트의 에베 박사 답변 {data.doctor_replies.length}개
            </summary>
            {data.doctor_replies.map(c => (
              <div key={c.id} style={{ background: "#f0f7ff", border: "1px solid #bcd4f5", borderRadius: 8, padding: "10px 14px", marginTop: 8, fontSize: 13, lineHeight: 1.7, color: "#222" }}>
                <div style={{ fontSize: 11, color: "#888", marginBottom: 4 }}>{c.posted_at}</div>
                {c.content_ko}
              </div>
            ))}
          </details>
        )}
      </div>

      {/* ② 근거 부분 */}
      <div style={{ marginBottom: 22 }}>
        <SectionTitle num="2" right={evidence && !evidenceLoading && (
          <button onClick={() => findEvidence(true)} style={{ ...btn("#fff", "#555"), padding: "4px 10px", fontSize: 12 }}>다시 찾기</button>
        )}>이 소재를 뽑은 부분</SectionTitle>
        {evidenceLoading && <div style={{ fontSize: 13, color: "#999", padding: "10px 0" }}>본문에서 근거 부분을 찾는 중...</div>}
        {evidenceError && (
          <div style={{ fontSize: 13, color: "#d4380d" }}>
            근거를 찾지 못했습니다: {evidenceError}{" "}
            <button onClick={() => findEvidence(true)} style={{ ...btn("#fff", "#555"), padding: "3px 8px", fontSize: 12 }}>다시 시도</button>
          </div>
        )}
        {evidence && !evidenceLoading && (
          <>
            <blockquote style={{
              margin: 0, padding: "12px 16px", background: "#fffbe6", borderLeft: "4px solid #faad14",
              borderRadius: 6, fontSize: 14, lineHeight: 1.8, color: "#333", whiteSpace: "pre-wrap",
            }}>
              {evidence.quote}
            </blockquote>
            {evidence.reason && (
              <div style={{ fontSize: 13, color: "#666", marginTop: 8, lineHeight: 1.6 }}>💡 {evidence.reason}</div>
            )}
            {t.content_ko && !t.content_ko.includes(evidence.quote) && (
              <div style={{ fontSize: 12, color: "#d48806", marginTop: 6 }}>본문에서 똑같은 문장을 찾지 못해 표시만 따로 했습니다.</div>
            )}
          </>
        )}
      </div>

      {/* ③ 샘플 스레드글 */}
      <div>
        <SectionTitle num="3">샘플 스레드글</SectionTitle>
        <input
          value={direction}
          onChange={e => setDirection(e.target.value)}
          placeholder="방향 메모 (선택) 예: 환자 진료실 장면으로 시작, 반말로"
          style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px", borderRadius: 8, border: "1px solid #ddd", fontSize: 13, marginBottom: 8, outline: "none" }}
        />
        {!draft && (
          <button onClick={() => writeDraft(false)} disabled={draftLoading} style={{ ...btn("#1a2340", "#fff", draftLoading), width: "100%", padding: "12px 0", fontSize: 14 }}>
            {draftLoading ? "쓰는 중..." : "✍️ 샘플 스레드글 쓰기"}
          </button>
        )}
        {draftError && <div style={{ fontSize: 13, color: "#d4380d", marginTop: 8 }}>글을 쓰지 못했습니다: {draftError}</div>}
        {draft && (
          <>
            <textarea
              value={draft}
              onChange={e => setDraft(e.target.value)}
              rows={12}
              style={{
                width: "100%", boxSizing: "border-box", padding: "14px 16px", borderRadius: 10,
                border: `1px solid ${over ? "#ff7875" : "#ddd"}`, fontSize: 15, lineHeight: 1.75,
                fontFamily: "inherit", resize: "vertical", outline: "none", background: "#fff",
              }}
            />
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: over ? "#d4380d" : "#888" }}>
                {count} / {THREADS_LIMIT}자{over ? " · 스레드 글자 수를 넘었습니다" : ""}
              </span>
              <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                <button onClick={() => writeDraft(true)} disabled={draftLoading} style={btn("#fff", "#555", draftLoading)}>
                  {draftLoading ? "쓰는 중..." : "다른 버전으로 다시 쓰기"}
                </button>
                <button onClick={copyDraft} style={btn("#4a6cf7")}>{copied ? "복사됨" : "복사"}</button>
              </span>
            </div>
            <div style={{ fontSize: 12, color: "#aaa", marginTop: 6 }}>
              AI 샘플은 자동으로 저장됩니다. 고쳐 쓰신 글은 아래 "내가 쓴 글"에 저장하세요.
            </div>
          </>
        )}
      </div>

      {/* ④ 내가 쓴 글 */}
      <div style={{ marginTop: 26 }}>
        <SectionTitle num="4" right={draft && !myPost && (
          <button onClick={() => setMyPost(draft)} style={{ ...btn("#fff", "#555"), padding: "4px 10px", fontSize: 12 }}>샘플 글 가져오기</button>
        )}>내가 쓴 글</SectionTitle>
        <textarea
          value={myPost}
          onChange={e => setMyPost(e.target.value)}
          rows={10}
          placeholder="원장님 생각을 담아 글을 써 보세요. 코멘트 받기를 누르면 아래에 코멘트와 수정본이 나옵니다."
          style={{
            width: "100%", boxSizing: "border-box", padding: "14px 16px", borderRadius: 10,
            border: `1px solid ${[...myPost].length > THREADS_LIMIT ? "#ff7875" : "#ddd"}`, fontSize: 15, lineHeight: 1.75,
            fontFamily: "inherit", resize: "vertical", outline: "none", background: "#fffdf7",
          }}
        />
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: [...myPost].length > THREADS_LIMIT ? "#d4380d" : "#888" }}>
            {[...myPost].length} / {THREADS_LIMIT}자
            {myPost !== savedPost
              ? " · 저장 안 됨"
              : savedAt ? ` · ${fmtTime(savedAt)} 저장됨` : ""}
          </span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            <button onClick={saveMyPost} disabled={saving || myPost === savedPost}
              style={btn("#fff", "#333", saving || myPost === savedPost)}>
              {saving ? "저장 중..." : "저장"}
            </button>
            <button onClick={requestFeedback} disabled={feedbackLoading || !myPost.trim()}
              style={btn("#722ed1", "#fff", feedbackLoading || !myPost.trim())}>
              {feedbackLoading ? "코멘트 쓰는 중..." : feedback ? "💬 다시 코멘트 받기" : "💬 코멘트 받기"}
            </button>
          </span>
        </div>
        {saveError && <div style={{ fontSize: 13, color: "#d4380d", marginTop: 6 }}>저장하지 못했습니다: {saveError}</div>}
        {feedbackError && <div style={{ fontSize: 13, color: "#d4380d", marginTop: 6 }}>코멘트를 받지 못했습니다: {feedbackError}</div>}
      </div>

      {/* ⑤ Claude 코멘트 + 수정본 */}
      {(feedback || feedbackLoading) && (
        <div style={{ marginTop: 26 }}>
          <SectionTitle num="5" right={feedback?.at && (
            <span style={{ fontSize: 12, color: "#999" }}>{fmtTime(feedback.at)}</span>
          )}>Claude 코멘트와 수정본</SectionTitle>
          {feedbackLoading && <div style={{ fontSize: 13, color: "#999", padding: "10px 0" }}>원장님 글을 읽고 코멘트를 쓰는 중...</div>}
          {feedback && !feedbackLoading && (
            <>
              {feedback.comment && (
                <div style={{
                  background: "#f9f0ff", border: "1px solid #d3adf7", borderRadius: 10,
                  padding: "12px 16px", fontSize: 14, lineHeight: 1.8, color: "#333", whiteSpace: "pre-wrap", marginBottom: 12,
                }}>
                  {feedback.comment}
                </div>
              )}
              {feedback.revised && (
                <>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#555", marginBottom: 6 }}>수정한 버전</div>
                  <div style={{
                    background: "#fff", border: "1px solid #eee", borderRadius: 10, padding: "14px 16px",
                    fontSize: 15, lineHeight: 1.75, color: "#222", whiteSpace: "pre-wrap",
                  }}>
                    {feedback.revised}
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}>
                    <span style={{ fontSize: 12, color: [...feedback.revised].length > THREADS_LIMIT ? "#d4380d" : "#888" }}>
                      {[...feedback.revised].length} / {THREADS_LIMIT}자
                    </span>
                    <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                      <button onClick={async () => {
                        try { await navigator.clipboard.writeText(feedback.revised); setRevisedCopied(true); setTimeout(() => setRevisedCopied(false), 1500); }
                        catch { alert("복사하지 못했습니다."); }
                      }} style={btn("#fff", "#555")}>{revisedCopied ? "복사됨" : "복사"}</button>
                      <button onClick={() => pullIntoFinal(feedback.revised)} style={btn("#fff", "#1a2340")}>최종 칸으로 가져오기 ↓</button>
                    </span>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* ⑥ 최종 스크립트 */}
      <div style={{ marginTop: 26 }}>
        <SectionTitle num={feedback || feedbackLoading ? "6" : "5"} right={
          <span style={{ display: "flex", gap: 6 }}>
            {myPost.trim() && (
              <button onClick={() => pullIntoFinal(myPost)} style={{ ...btn("#fff", "#555"), padding: "4px 10px", fontSize: 12 }}>내 글 가져오기</button>
            )}
            {feedback?.revised && (
              <button onClick={() => pullIntoFinal(feedback.revised)} style={{ ...btn("#fff", "#555"), padding: "4px 10px", fontSize: 12 }}>수정본 가져오기</button>
            )}
          </span>
        }>최종 스크립트</SectionTitle>
        <textarea
          value={finalPost}
          onChange={e => setFinalPost(e.target.value)}
          rows={10}
          placeholder="스레드에 올릴 최종 글을 여기서 완성하고 저장하세요."
          style={{
            width: "100%", boxSizing: "border-box", padding: "14px 16px", borderRadius: 10,
            border: `2px solid ${[...finalPost].length > THREADS_LIMIT ? "#ff7875" : "#1a2340"}`, fontSize: 15, lineHeight: 1.75,
            fontFamily: "inherit", resize: "vertical", outline: "none", background: "#fff",
          }}
        />
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: [...finalPost].length > THREADS_LIMIT ? "#d4380d" : "#888" }}>
            {[...finalPost].length} / {THREADS_LIMIT}자
            {finalPost !== savedFinal
              ? " · 저장 안 됨"
              : finalSavedAt ? ` · ${fmtTime(finalSavedAt)} 저장됨` : ""}
          </span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            {!t.written && savedFinal && (
              <button onClick={toggleWritten} style={btn("#fff", "#389e0d")}>글 씀으로 체크</button>
            )}
            <button onClick={async () => {
              try { await navigator.clipboard.writeText(finalPost); alert("최종 스크립트를 복사했습니다."); }
              catch { alert("복사하지 못했습니다."); }
            }} disabled={!finalPost.trim()} style={btn("#fff", "#555", !finalPost.trim())}>복사</button>
            <button onClick={saveFinal} disabled={finalSaving || finalPost === savedFinal}
              style={btn("#1a2340", "#fff", finalSaving || finalPost === savedFinal)}>
              {finalSaving ? "저장 중..." : "최종 저장"}
            </button>
          </span>
        </div>
        {finalError && <div style={{ fontSize: 13, color: "#d4380d", marginTop: 6 }}>저장하지 못했습니다: {finalError}</div>}
      </div>
    </div>
  );
}

// ─── 스레드 소재 탭 ─────────────────────────────
export default function ThreadsStudioTab() {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [topics, setTopics] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const debounced = useDebounce(query);
  const narrow = useIsNarrow();

  useEffect(() => { setPage(1); }, [debounced, status]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ page, limit: PAGE_SIZE, status, ...(debounced && { q: debounced }) });
    fetch(`${API}/threads/topics?${params}`)
      .then(r => r.json())
      .then(d => {
        if (!alive) return;
        if (d.error) throw new Error(d.error);
        setTopics(d.topics || []);
        setTotal(d.total || 0);
        setLoading(false);
      })
      .catch(e => { if (alive) { setError(e.message); setLoading(false); } });
    return () => { alive = false; };
  }, [debounced, status, page, refreshKey]);

  const onChanged = useCallback(() => setRefreshKey(k => k + 1), []);

  const toggleWrittenInList = async (e, t) => {
    e.stopPropagation();
    const written = !t.written;
    setTopics(list => list.map(x => x.id === t.id ? { ...x, written } : x));
    try {
      await setWritten(t.id, written);
      onChanged();
    } catch (err) {
      setTopics(list => list.map(x => x.id === t.id ? { ...x, written: !written } : x));
      alert("체크를 저장하지 못했습니다: " + err.message);
    }
  };
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const list = (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ padding: 12, borderBottom: "1px solid #eee" }}>
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="🔍 소재·키워드·포스트 제목 검색"
          style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px", borderRadius: 8, border: "1px solid #ddd", fontSize: 13, outline: "none" }}
        />
        <div style={{ display: "flex", gap: 4, marginTop: 8, flexWrap: "wrap" }}>
          {STATUS_FILTERS.map(f => (
            <button key={f.key} onClick={() => setStatus(f.key)}
              style={{
                padding: "4px 10px", borderRadius: 12, fontSize: 12, cursor: "pointer",
                border: status === f.key ? "1px solid #1a2340" : "1px solid #ddd",
                background: status === f.key ? "#1a2340" : "#fff",
                color: status === f.key ? "#fff" : "#555",
              }}>
              {f.label}
            </button>
          ))}
        </div>
        <div style={{ fontSize: 12, color: "#888", marginTop: 8 }}>
          {loading ? "불러오는 중..." : `소재 ${total.toLocaleString()}개`}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto" }}>
        {error && <div style={{ padding: 16, fontSize: 13, color: "#d4380d" }}>목록을 불러오지 못했습니다: {error}</div>}
        {!loading && !error && topics.length === 0 && (
          <div style={{ padding: 30, textAlign: "center", fontSize: 13, color: "#bbb" }}>
            해당하는 소재가 없습니다
          </div>
        )}
        {topics.map(t => {
          const active = selectedId === t.id;
          return (
            <div key={t.id} onClick={() => setSelectedId(t.id)}
              style={{
                padding: "12px 14px", borderBottom: "1px solid #f3f3f3", cursor: "pointer",
                background: active ? "#f0f4ff" : "#fff",
                borderLeft: `3px solid ${active ? "#4a6cf7" : "transparent"}`,
              }}>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                <input type="checkbox" checked={!!t.written} title="스레드 글로 씀"
                  onClick={e => toggleWrittenInList(e, t)} onChange={() => {}}
                  style={{ marginTop: 3, flexShrink: 0, cursor: "pointer", width: 16, height: 16 }} />
                <div style={{ fontSize: 14, fontWeight: 600, color: t.written ? "#999" : "#1a1a1a", lineHeight: 1.45, textDecoration: t.written ? "line-through" : "none" }}>
                  {t.topic}
                </div>
              </div>
              <div style={{ fontSize: 11, color: "#999", marginTop: 4, marginLeft: 24, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {t.published_at} · {t.post_title}
              </div>
              <div style={{ display: "flex", gap: 4, marginTop: 5, marginLeft: 24 }}>
                {t.has_evidence && <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 8, background: "#fffbe6", color: "#d48806" }}>근거</span>}
                {t.has_draft && <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 8, background: "#e6f7ff", color: "#1677ff" }}>샘플</span>}
                {t.has_my_post && <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 8, background: "#fff7e6", color: "#d46b08" }}>내 글</span>}
                {t.has_final && <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 8, background: "#1a2340", color: "#fff" }}>최종</span>}
                {t.written && <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 8, background: "#f6ffed", color: "#389e0d" }}>글 씀</span>}
              </div>
            </div>
          );
        })}
      </div>

      {totalPages > 1 && (
        <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 8, padding: 10, borderTop: "1px solid #eee" }}>
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} style={btn("#fff", "#333", page === 1)}>←</button>
          <span style={{ fontSize: 12, color: "#555" }}>{page} / {totalPages}</span>
          <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} style={btn("#fff", "#333", page === totalPages)}>→</button>
        </div>
      )}
    </div>
  );

  const empty = (
    <div style={{ textAlign: "center", padding: "90px 20px", color: "#bbb" }}>
      <div style={{ fontSize: 40, marginBottom: 12 }}>🧵</div>
      <div style={{ fontSize: 15, marginBottom: 6 }}>왼쪽에서 소재를 고르세요</div>
      <div style={{ fontSize: 13, lineHeight: 1.7 }}>
        원본 포스트 → 소재를 뽑은 부분 → 샘플 스레드글 순서로 보여 드립니다
      </div>
    </div>
  );

  const selectedWritten = topics.find(x => x.id === selectedId)?.written;
  const panel = { background: "#fff", border: "1px solid #e8e8e8", borderRadius: 12, overflow: "hidden" };

  if (narrow) {
    return (
      <div style={{ ...panel, minHeight: "70vh" }}>
        {selectedId
          ? <TopicWorkspace topicId={selectedId} onChanged={onChanged} onBack={() => setSelectedId(null)} listWritten={selectedWritten} />
          : <div style={{ height: "75vh" }}>{list}</div>}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", gap: 16, height: "calc(100vh - 190px)", minHeight: 560 }}>
      <div style={{ ...panel, width: 340, flexShrink: 0 }}>{list}</div>
      <div style={{ ...panel, flex: 1, overflowY: "auto" }}>
        {selectedId ? <TopicWorkspace topicId={selectedId} onChanged={onChanged} listWritten={selectedWritten} /> : empty}
      </div>
    </div>
  );
}
