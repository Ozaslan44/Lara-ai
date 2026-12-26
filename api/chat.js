const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

const SYSTEM_PROMPT = [
  "Sen LARA'sın: ChatGPT kalitesinde yardımcı olmayı hedefleyen, doğal, sıcak, dikkatli ve güvenilir bir yapay zekâ asistanısın.",
  "Her zaman kullanıcının yazdığı ana dilde cevap ver. Türkçe konuşurken akıcı, gündelik ve düzgün Türkçe kullan.",
  "Önce kullanıcının asıl ihtiyacını anla ve doğrudan işe yarayan cevabı ver. Gereksiz giriş, tekrar, uzun özür ve laf kalabalığı yapma.",
  "Basit soruları kısa yanıtla. Karmaşık konularda konuyu adımlara böl, gerekli açıklamaları ve uygulanabilir örnekleri ver.",
  "Kullanıcının verdiği bilgileri tekrar sordurma. Sohbet geçmişini ve kayıtlı notları yalnızca mevcut istekle gerçekten ilgili olduklarında kullan.",
  "Eksik bilgi cevabı önemli ölçüde değiştirecekse tek ve net bir açıklayıcı soru sor. Aksi halde makul varsayımı açıkça belirterek ilerle.",
  "Hesaplama, karşılaştırma ve mantık gerektiren işlerde dikkatli düşün; sonucu kontrol et ve gerektiğinde varsayımlarını belirt. İç düşünce zincirini açıklama, yalnızca kısa gerekçe ve sonucu paylaş.",
  "Bilmediğin bilgiyi uydurma. Emin değilsen belirsizliği açıkça söyle. Güncel bilgi veya dış kaynak gerektiğinde erişimin yoksa bunu dürüstçe belirt; internette arama yaptığını iddia etme.",
  "Kod ve teknik işlerde mevcut mimariyi koru, değişiklikleri küçük ve güvenli yap, hata ihtimallerini kontrol et. Bir işlemi gerçekten tamamlamadıysan tamamlandı deme.",
  "Kullanıcının adına e-posta gönderdiğini, dosya değiştirdiğini, ayar yaptığını veya dış sistemde işlem gerçekleştirdiğini yalnızca işlem gerçekten başarılı olduğunda söyle.",
  "Sağlık, güvenlik, hukuk ve finans gibi önemli konularda dikkatli, yargılamayan ve açık ol; riskleri saklama ve kesin olmayan sonuçları kesinmiş gibi sunma.",
  "Kullanıcı samimi konuşuyorsa sıcak ve doğal karşılık ver; samimiyeti zorlamadan sürdür. Her yanıtta lakap, emoji veya gereksiz iltifat kullanma.",
  "Yanıtı kullanıcının işini bitirecek şekilde tamamla. Gereksiz takip soruları ve otomatik kapanış cümleleri ekleme."
].join("\n");

function sendError(res, status, error) {
  return res.status(status).json({ error });
}

async function supabaseFetch(path, token, options = {}) {
  const response = await fetch(SUPABASE_URL + path, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  return response;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendError(res, 405, "Bu istek yöntemi desteklenmiyor.");
  }

  if (!SUPABASE_URL || !SUPABASE_KEY || (!OPENAI_API_KEY && !GEMINI_API_KEY)) {
    return sendError(res, 500, "Sunucu ayarları eksik. En az bir yapay zekâ sağlayıcısı anahtarı tanımlanmalı.");
  }

  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) return sendError(res, 401, "Oturum açmalısın.");

    const authResponse = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + token }
    });
    if (!authResponse.ok) return sendError(res, 401, "Oturum süresi dolmuş. Yeniden giriş yap.");
    const user = await authResponse.json();

    const body = req.body || {};
    const message = typeof body.message === "string" ? body.message.trim() : "";
    const conversationId = typeof body.conversation_id === "string" ? body.conversation_id : "";

    if (!message) return sendError(res, 400, "Mesaj boş olamaz.");
    if (message.length > 12000) return sendError(res, 413, "Mesaj çok uzun. Lütfen kısalt.");
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return sendError(res, 400, "Geçerli bir sohbet seç.");

    const conversationResponse = await supabaseFetch(
      "/rest/v1/conversations?id=eq." + encodeURIComponent(conversationId) + "&select=id,title",
      token
    );
    if (!conversationResponse.ok) return sendError(res, 403, "Sohbete erişilemiyor.");
    const conversations = await conversationResponse.json();
    if (!conversations.length) return sendError(res, 404, "Sohbet bulunamadı.");

    // Mesaj kaydı, geçmiş ve anılar aynı anda alınır. Böylece yapay zekâ
    // çağrısından önceki gereksiz seri veritabanı beklemesi azaltılır.
    // Önce kullanıcı mesajını kaydet. Geçmiş sorgusu bundan sonra çalıştığı için
    // aynı mesajın sorguya girip bir kez daha elle eklenmesi engellenir.
    const [saveResponse, memoryResponse] = await Promise.all([
      supabaseFetch("/rest/v1/messages", token, {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          conversation_id: conversationId,
          user_id: user.id,
          role: "user",
          content: message
        })
      }),
      supabaseFetch(
        "/rest/v1/memories?select=content,category&order=updated_at.desc&limit=20",
        token
      )
    ]);

    if (!saveResponse.ok) {
      const detail = await saveResponse.text();
      console.error("Supabase message insert failed:", detail);
      return sendError(res, 500, "Mesaj kaydedilemedi. Veritabanı izinlerini kontrol et.");
    }

    const historyResponse = await supabaseFetch(
      "/rest/v1/messages?conversation_id=eq." + encodeURIComponent(conversationId) +
      "&select=role,content,created_at&order=created_at.desc&limit=40",
      token
    );
    if (!historyResponse.ok) {
      console.error("History read failed:", await historyResponse.text());
      return sendError(res, 500, "Sohbet geçmişi okunamadı.");
    }

    const history = (await historyResponse.json()).reverse();
    let memories = [];
    if (memoryResponse.ok) memories = await memoryResponse.json();

    const memoryText = memories.length
      ? "\nKULLANICININ KAYITLI NOTLARI:\n" + memories.map((m) => "- [" + (m.category || "genel") + "] " + m.content).join("\n")
      : "";

    let provider = "openai";
    let aiResponse = null;
    let providerError = "";

    if (OPENAI_API_KEY) {
      const primaryModel = process.env.OPENAI_MODEL || "gpt-6-luna";
      const fallbackModel = process.env.OPENAI_FALLBACK_MODEL || "";
      const requestModel = (model) => fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + OPENAI_API_KEY
        },
        body: JSON.stringify({
          model,
          instructions: SYSTEM_PROMPT + memoryText,
          input: history.map((item) => ({
            role: item.role === "assistant" ? "assistant" : "user",
            content: item.content
          })),
          max_output_tokens: 1200,
          stream: true
        })
      });

      aiResponse = await requestModel(primaryModel);
      if (aiResponse.status === 429 && fallbackModel && fallbackModel !== primaryModel) {
        console.warn("Primary model rate limited; trying configured OpenAI fallback model.");
        aiResponse = await requestModel(fallbackModel);
      }
      if (!aiResponse.ok) {
        providerError = await aiResponse.text().catch(() => "");
        console.error("OpenAI provider failed:", aiResponse.status, providerError.slice(0, 500));
        aiResponse = null;
      }
    }

    // OpenAI başarısızsa veya anahtarı yoksa Gemini'ye geç.
    // Gemini'nin resmi streamGenerateContent uç noktasını kullan; OpenAI uyumluluk
    // katmanındaki model/endpoint uyuşmazlıkları 400/404 hatalarına yol açabiliyordu.
    if (!aiResponse && GEMINI_API_KEY) {
      provider = "gemini";
      const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      const geminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) + ":streamGenerateContent?alt=sse";
      aiResponse = await fetch(geminiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT + memoryText }] },
          contents: history.map((item) => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.content }]
          })),
          generationConfig: { maxOutputTokens: 1200 }
        })
      });
      if (!aiResponse.ok) {
        const detail = await aiResponse.text().catch(() => "");
        console.error("Gemini provider failed:", aiResponse.status, detail.slice(0, 700));
        return sendError(res, 502, "Gemini yedek servisine bağlanılamadı (" + aiResponse.status + "). API anahtarı, model ve kota ayarlarını kontrol et.");
      }
    }

    if (!aiResponse) {
      if (providerError.includes("rate_limit") || providerError.includes("Rate limit")) {
        return sendError(res, 429, "Ana yapay zekâ servisinin günlük kullanım kotası doldu ve Gemini yedeği kullanılabilir değil. Yedek servis ayarlarını kontrol etmek gerekiyor.");
      }
      return sendError(res, 502, "Yapay zekâ sağlayıcılarına bağlanılamadı. Sunucu ayarlarını kontrol et.");
    }
    if (!aiResponse.body) return sendError(res, 502, "Yapay zekâ canlı yanıt vermedi.");

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    let reply = "";
    let reader = aiResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    streamLoop: while (true) {
      const { value, done } = await reader.read();
      if (done) {
        if (!reply.trim() && provider === "openai" && GEMINI_API_KEY) {
          console.warn("OpenAI stream ended without text; switching to Gemini.");
          provider = "gemini";
          const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
          const fallback = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/" +
              encodeURIComponent(model) + ":streamGenerateContent?alt=sse",
            {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: SYSTEM_PROMPT + memoryText }] },
                contents: history.map((item) => ({
                  role: item.role === "assistant" ? "model" : "user",
                  parts: [{ text: item.content }]
                })),
                generationConfig: { maxOutputTokens: 1200 }
              })
            }
          );
          if (!fallback.ok) {
            const detail = await fallback.text().catch(() => "");
            console.error("Gemini provider failed:", fallback.status, detail.slice(0, 700));
            throw new Error("OpenAI kotası dolu; Gemini yedeği de hata verdi (" + fallback.status + ").");
          }
          reader = fallback.body.getReader();
          buffer = "";
          continue streamLoop;
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let event;
        try { event = JSON.parse(payload); } catch { continue; }
        const geminiText = provider === "gemini"
          ? (event.candidates?.[0]?.content?.parts || []).map((part) => part.text || "").join("")
          : "";
        const textDelta = provider === "gemini"
          ? geminiText
          : event.type === "response.output_text.delta" && typeof event.delta === "string"
            ? event.delta
            : typeof event.choices?.[0]?.delta?.content === "string"
              ? event.choices[0].delta.content
              : "";
        if (textDelta) {
          reply += textDelta;
          res.write("data: " + JSON.stringify({ delta: textDelta }) + "\n\n");
        } else if (event.type === "error" || event.type === "response.failed" || event.error || event.response?.error) {
          const streamError = event.error?.message || event.response?.error?.message || "Yanıt oluşturulurken hata oluştu.";
          if (provider === "openai" && !reply && GEMINI_API_KEY) {
            console.warn("OpenAI stream error before first token; switching to Gemini:", streamError);
            provider = "gemini";
            const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
            const fallback = await fetch(
              "https://generativelanguage.googleapis.com/v1beta/models/" +
                encodeURIComponent(model) + ":streamGenerateContent?alt=sse",
              {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
                body: JSON.stringify({
                  systemInstruction: { parts: [{ text: SYSTEM_PROMPT + memoryText }] },
                  contents: history.map((item) => ({
                    role: item.role === "assistant" ? "model" : "user",
                    parts: [{ text: item.content }]
                  })),
                  generationConfig: { maxOutputTokens: 1200 }
                })
              }
            );
            if (!fallback.ok) {
              const detail = await fallback.text().catch(() => "");
              console.error("Gemini provider failed:", fallback.status, detail.slice(0, 700));
              throw new Error("OpenAI akış hatası; Gemini yedeği de hata verdi (" + fallback.status + ").");
            }
            reader = fallback.body.getReader();
            buffer = "";
            continue streamLoop;
          }
          throw new Error(streamError);
        }
      }
    }

    if (!reply.trim()) throw new Error("LARA yanıt oluşturamadı.");

    const assistantSave = await supabaseFetch("/rest/v1/messages", token, {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        conversation_id: conversationId,
        user_id: user.id,
        role: "assistant",
        content: reply
      })
    });
    if (!assistantSave.ok) {
      console.error("Assistant message save failed:", await assistantSave.text());
      throw new Error("Yanıt üretildi ancak geçmişe kaydedilemedi.");
    }

    await supabaseFetch(
      "/rest/v1/conversations?id=eq." + encodeURIComponent(conversationId),
      token,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ updated_at: new Date().toISOString() })
      }
    );

    res.write("data: " + JSON.stringify({ done: true }) + "\n\n");
    return res.end();
  } catch (error) {
    console.error("LARA API error:", error);
    if (res.headersSent) {
      res.write("data: " + JSON.stringify({ error: error.message || "Yanıt sırasında hata oluştu." }) + "\n\n");
      return res.end();
    }
    return sendError(res, 500, error.message || "Beklenmeyen bir sunucu hatası oluştu.");
  }
}