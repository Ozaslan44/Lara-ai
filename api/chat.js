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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestWithRetry(provider) {
  const maxAttempts = provider.retry?.maxAttempts || 1;
  const retryStatuses = provider.retry?.statuses || [];
  let lastResponse;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    lastResponse = await provider.request();
    if (lastResponse.ok || !retryStatuses.includes(lastResponse.status) || attempt === maxAttempts) {
      return lastResponse;
    }

    const retryAfter = Number(lastResponse.headers.get("retry-after"));
    const backoff = Math.min(4000, 800 * (2 ** (attempt - 1)));
    const delay = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(5000, retryAfter * 1000)
      : backoff + Math.floor(Math.random() * 250);

    console.warn("LARA provider retry:", provider.name, "status:", lastResponse.status, "attempt:", attempt, "delayMs:", delay);
    await lastResponse.body?.cancel().catch(() => {});
    await sleep(delay);
  }

  return lastResponse;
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
    return sendError(res, 500, "Sunucu ayarları eksik. Vercel ortam değişkenlerini kontrol et.");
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

    const primaryModel = process.env.OPENAI_MODEL || "gpt-6-luna";
    const fallbackModel = process.env.OPENAI_FALLBACK_MODEL || "";
    const providers = [];
    if (OPENAI_API_KEY) providers.push({
        name: "OpenAI primary",
        request: () => fetch("https://api.openai.com/v1/responses", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + OPENAI_API_KEY
          },
          body: JSON.stringify({
            model: primaryModel,
            instructions: SYSTEM_PROMPT + memoryText,
            input: history.map((item) => ({
              role: item.role === "assistant" ? "assistant" : "user",
              content: item.content
            })),
            max_output_tokens: 1200,
            stream: true
          })
        })
      });
    
    if (OPENAI_API_KEY && fallbackModel && fallbackModel !== primaryModel) {
      providers.push({
        name: "OpenAI fallback",
        request: () => fetch("https://api.openai.com/v1/responses", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + OPENAI_API_KEY
          },
          body: JSON.stringify({
            model: fallbackModel,
            instructions: SYSTEM_PROMPT + memoryText,
            input: history.map((item) => ({
              role: item.role === "assistant" ? "assistant" : "user",
              content: item.content
            })),
            max_output_tokens: 1200,
            stream: true
          })
        })
      });
    }

    if (GEMINI_API_KEY) {
      providers.push({
        name: "Gemini fallback",
        request: () => fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + GEMINI_API_KEY
          },
          body: JSON.stringify({
            model: process.env.GEMINI_MODEL || "gemini-helium",
            messages: [
              { role: "system", content: SYSTEM_PROMPT + memoryText },
              ...history.map((item) => ({
                role: item.role === "assistant" ? "assistant" : "user",
                content: item.content
              }))
            ],
            max_tokens: 1200,
            stream: true
          })
        }),
        retry: { maxAttempts: 3, statuses: [503] }
      });
    }

    let reply = "";
    let lastProviderError = null;
    let streamStarted = false;

    for (const provider of providers) {
      try {
        const providerResponse = await requestWithRetry(provider);
        if (!providerResponse.ok) {
          const errorData = await providerResponse.json().catch(() => ({}));
          const detail = errorData.error?.message || errorData.message || JSON.stringify(errorData) || ("HTTP " + providerResponse.status);
          const providerError = new Error(provider.name + ": " + detail);
          providerError.status = providerResponse.status;
          throw providerError;
        }
        if (!providerResponse.body) throw new Error(provider.name + ": canlı yanıt akışı bulunamadı.");

        const reader = providerResponse.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let providerReply = "";
        let done = false;

        while (!done) {
          const { value, done: streamDone } = await reader.read();
          if (streamDone) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;

            let event;
            try { event = JSON.parse(payload); } catch { continue; }

            if (event.type === "error" || event.type === "response.failed" || event.error) {
              throw new Error(event.error?.message || event.response?.error?.message || event.message || provider.name + ": akış hatası.");
            }

            const textDelta = event.type === "response.output_text.delta" && typeof event.delta === "string"
              ? event.delta
              : typeof event.choices?.[0]?.delta?.content === "string"
                ? event.choices[0].delta.content
                : "";

            if (textDelta) {
              providerReply += textDelta;
              if (!streamStarted) {
                res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
                res.setHeader("Cache-Control", "no-cache, no-transform");
                res.setHeader("Connection", "keep-alive");
                res.setHeader("X-Accel-Buffering", "no");
                if (typeof res.flushHeaders === "function") res.flushHeaders();
                streamStarted = true;
              }
              res.write("data: " + JSON.stringify({ delta: textDelta }) + "\n\n");
            }
            if (event.type === "response.completed" || event.choices?.[0]?.finish_reason) done = true;
          }
        }

        if (!providerReply.trim()) throw new Error(provider.name + ": boş yanıt döndürdü.");
        reply = providerReply;
        console.info("LARA response provider:", provider.name);
        break;
      } catch (providerError) {
        lastProviderError = providerError;
        console.error("LARA provider failed:", provider.name, providerError.message);
        if (streamStarted) throw providerError;
        // İlk metin parçası gönderilmeden önce hata oluştuysa güvenle sonraki sağlayıcı denenebilir.
      }
    }

    if (!reply.trim()) {
      const error = lastProviderError || new Error("Kullanılabilir yapay zekâ sağlayıcısı bulunamadı.");
      if (error.status === 429 || /rate limit|quota|limit reached/i.test(error.message)) {
        throw new Error("Ana yapay zekâ kotası doldu ve yedek sağlayıcılar da yanıt veremedi. Lütfen biraz sonra tekrar dene.");
      }
      if (error.status === 503) {
        throw new Error("Yapay zekâ servisleri şu anda yoğun. LARA kısa süre içinde yeniden denenebilir; lütfen biraz sonra tekrar gönder.");
      }
      throw error;
    }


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