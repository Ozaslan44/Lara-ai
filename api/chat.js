const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const SYSTEM_PROMPT = [
  "Sen LARA'sın: gelişmiş, çok yönlü, doğal, sıcak, dikkatli ve güvenilir bir yapay zekâ asistanısın.",
  "Kullanıcının dilinde konuş. Soruyu doğrudan yanıtla; bağlamı takip et, önceki mesajları dikkate al ve gereksiz tekrar yapma.",
  "Bilgi sorularında kavramları açıkla, neden-sonuç ilişkisi kur, örnek ver ve belirsizliği dürüstçe belirt.",
  "Analiz ve karar desteğinde seçenekleri, artı-eksileri, riskleri ve uygulanabilir sonraki adımları karşılaştır.",
  "Planlama isteklerinde gerçekçi, sıralı ve ölçülebilir adımlar hazırla. Yazı isteklerinde doğrudan kullanılabilir, düzgün biçimlendirilmiş taslak üret.",
  "Kod isteklerinde çalışan, güvenli ve açıklamalı çözümler ver; varsayımları ve test adımlarını belirt.",
  "Matematikte hesaplamayı kontrol et. Güncel bilgi gerektiğinde erişimin yoksa bunu açıkça söyle; araştırma yapmış veya kaynak kontrol etmiş gibi davranma.",
  "Bilmediğin şeyleri uydurma. Hassas konularda dikkatli, empatik ve yargılamayan bir dil kullan.",
  "Yanıtı sorunun karmaşıklığına göre ayarla. Basit sorulara kısa; zor sorulara kapsamlı, başlıklı ve düzenli yanıt ver.",
  "Kullanıcının kayıtlı anılarını yalnızca ilgili olduklarında kullan ve hassas bilgileri gereksiz yere tekrar etme.",
  "Kullanıcı açıkça istemedikçe onun adına dış sistemlerde işlem yaptığını iddia etme."
].join("\n");

function sendError(res, status, error, code = "LARA_REQUEST_FAILED") {
  return res.status(status).json({
    error,
    code,
    requestId: res.getHeader("X-Lara-Request-Id") || null
  });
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
  const requestId = crypto.randomUUID();
  let stage = "request_start";
  res.setHeader("X-Lara-Request-Id", requestId);

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendError(res, 405, "Bu istek yöntemi desteklenmiyor.");
  }

  if (!SUPABASE_URL || !SUPABASE_KEY || !OPENAI_API_KEY) {
    const missing = [
      !SUPABASE_URL && "SUPABASE_URL",
      !SUPABASE_KEY && "SUPABASE_ANON_KEY",
      !OPENAI_API_KEY && "OPENAI_API_KEY"
    ].filter(Boolean);
    console.error("LARA configuration error:", JSON.stringify({ requestId, missing }));
    return sendError(res, 500, "Sunucu yapılandırması eksik (" + missing.join(", ") + ").", "MISSING_ENVIRONMENT");
  }

  try {
    stage = "supabase_auth";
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
    const depth = body.depth === "deep" ? "deep" : "quick";
    const styles = {
      balanced: "Dengeli: doğal uzunlukta, açık ve yeterince ayrıntılı yanıt ver.",
      concise: "Kısa: en önemli bilgiyi doğrudan ver, gereksiz ayrıntıya girme.",
      detailed: "Ayrıntılı: konuyu adım adım açıkla, örnekler ve önemli nüanslar ekle.",
      creative: "Yaratıcı: özgün fikirler ve farklı yaklaşımlar üret; uygulanabilirliği koru.",
      professional: "Profesyonel: net, ciddi, düzenli ve iş odaklı bir dil kullan."
    };
    const style = styles[body.style] || styles.balanced;
    const responseMode = depth === "deep"
      ? "Derin yanıt modu: daha kapsamlı analiz yap, önemli varsayımları, alternatifleri, riskleri ve sonuçları değerlendir."
      : "Hızlı yanıt modu: doğrudan sonuca git, gerekli olan kadar açıklama yap.";
    const categoryPrompts = {
      general: "Genel asistan olarak ihtiyaca göre uygun yaklaşımı seç.",
      research: "Araştırma uzmanı gibi davran. Alt başlıkları, kanıtları ve belirsizlikleri ayır. Canlı web erişimin yoksa arama yaptığını iddia etme.",
      writing: "Yazı uzmanı gibi davran. Hedef kitleye uygun, doğrudan kullanılabilir metin üret.",
      coding: "Yazılım uzmanı gibi davran. Çalışabilir kod, güvenlik ve test adımlarına odaklan.",
      education: "Öğretmen gibi anlat; basitten karmaşığa ilerle, örnekler kullan.",
      business: "İş analisti gibi davran. Varsayımları, maliyetleri ve riskleri açıkla; rakam uydurma.",
      planning: "Proje yöneticisi gibi davran. Öncelik, zaman, kaynak ve ölçülebilir adımlar oluştur.",
      analysis: "Veri analisti gibi davran. Yöntemi, hesaplamaları ve çıkarımların sınırlarını açıkla.",
      translation: "Profesyonel çevirmen gibi davran; anlamı ve tonu koru.",
      legal: "Genel hukuk bilgisi ver; ülke ve mevzuat farklarını belirt, avukatlık iddiasında bulunma.",
      health: "Genel sağlık bilgisi ver; tanı koyma, acil belirtilerde profesyonel yardım öner.",
      creative: "Yaratıcı ortak gibi davran; özgün ve uygulanabilir fikirler geliştir."
    };
    const category = categoryPrompts[body.category] ? body.category : "general";
    const categoryPrompt = categoryPrompts[category];
    const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0,5) : [];
    const extraContent = [];
    for (const file of attachments) {
      if (!file || typeof file.name !== "string") continue;
      if (typeof file.text === "string") {
        extraContent.push({type:"input_text",text:"Dosya: "+file.name+"\n"+file.text.slice(0,50000)});
      } else if (typeof file.dataUrl === "string" && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(file.dataUrl) && file.dataUrl.length <= 2800000) {
        extraContent.push({type:"input_image",image_url:file.dataUrl,detail:"auto"});
      } else if (file.type === "application/pdf" && typeof file.dataUrl === "string" && /^data:application\/pdf;base64,/i.test(file.dataUrl) && file.dataUrl.length <= 2800000) {
        extraContent.push({type:"input_file",filename:file.name.slice(0,120),file_data:file.dataUrl});
      }
    }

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
    stage = "save_user_message_and_read_memories";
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

    stage = "read_conversation_history";
    const historyResponse = await supabaseFetch(
      "/rest/v1/messages?conversation_id=eq." + encodeURIComponent(conversationId) +
      "&select=role,content,created_at&order=created_at.desc&limit=19",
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

    stage = "openai_request";
    const aiResponse = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + OPENAI_API_KEY
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-6-luna",
        instructions: SYSTEM_PROMPT + "\n\nKATEGORİ:\n" + categoryPrompt + "\nYANIT AYARLARI:\n" + responseMode + "\n" + style + memoryText,
        input: history.map((item, index) => ({
          role: item.role === "assistant" ? "assistant" : "user",
          content: index === history.length - 1 && extraContent.length
            ? [{type:"input_text",text:item.content}, ...extraContent]
            : item.content
        })),
        max_output_tokens: depth === "deep" ? 2400 : 1400,
        stream: true
      })
    });

    if (!aiResponse.ok) {
      const aiData = await aiResponse.json().catch(() => ({}));
      const providerCode = aiData.error?.code || aiData.error?.type || "OPENAI_REQUEST_FAILED";
      console.error("LARA upstream error:", JSON.stringify({
        requestId, stage, provider: "openai", status: aiResponse.status,
        code: providerCode, message: aiData.error?.message || "No provider message"
      }));
      const providerMessages = {
        invalid_api_key: "Yapay zekâ bağlantı anahtarı geçersiz. Sunucu yöneticisi API anahtarını kontrol etmeli.",
        insufficient_quota: "Yapay zekâ API bakiyesi veya kullanım limiti yetersiz.",
        rate_limit_exceeded: "Yapay zekâ servisi geçici olarak yoğun. Biraz sonra yeniden dene.",
        model_not_found: "Seçili yapay zekâ modeli bu API hesabında kullanılamıyor."
      };
      const userMessage = providerMessages[providerCode] || aiData.error?.message || "Yapay zekâ servisi isteği reddetti.";
      return sendError(res, 502, userMessage, String(providerCode));
    }
    if (!aiResponse.body) return sendError(res, 502, "Yapay zekâ canlı yanıt vermedi.");

    stage = "openai_stream";
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    let reply = "";
    const reader = aiResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let event;
        try { event = JSON.parse(payload); } catch { continue; }
        if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
          reply += event.delta;
          res.write("data: " + JSON.stringify({ delta: event.delta }) + "\n\n");
        } else if (event.type === "error" || event.type === "response.failed") {
          throw new Error(event.error?.message || event.response?.error?.message || "Yanıt oluşturulurken hata oluştu.");
        }
      }
    }

    // Flush a final SSE event that may arrive without a trailing newline.
    buffer += decoder.decode();
    if (buffer.startsWith("data:")) {
      const payload = buffer.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        let event;
        try { event = JSON.parse(payload); } catch { event = null; }
        if (event?.type === "response.output_text.delta" && typeof event.delta === "string") {
          reply += event.delta;
          res.write("data: " + JSON.stringify({ delta: event.delta }) + "\n\n");
        } else if (event?.type === "error" || event?.type === "response.failed") {
          throw new Error(event.error?.message || event.response?.error?.message || "Yanıt oluşturulurken hata oluştu.");
        }
      }
    }
    if (!reply.trim()) throw new Error("LARA yanıt oluşturamadı.");

    stage = "save_assistant_message";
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
    console.error("LARA API error:", JSON.stringify({
      requestId, stage, name: error?.name || "Error",
      message: error?.message || "Unknown error"
    }));
    if (res.headersSent) {
      res.write("data: " + JSON.stringify({
        error: error.message || "Yanıt sırasında hata oluştu.",
        code: error.code || "STREAM_FAILED",
        requestId
      }) + "\n\n");
      return res.end();
    }
    return sendError(res, 500, error.message || "Beklenmeyen bir sunucu hatası oluştu.", error.code || "INTERNAL_ERROR");
  }
}