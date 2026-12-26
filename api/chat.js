
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  try {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_ANON_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;

    if (!supabaseUrl || !supabaseKey || !openaiKey) {
      return res.status(500).json({
        error: "Sunucu ortam değişkenleri eksik."
      });
    }

    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    if (!token) {
      return res.status(401).json({
        error: "Giriş yapmalısın."
      });
    }

    const userResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${token}`
        }
      }
    );

    if (!userResponse.ok) {
      return res.status(401).json({
        error: "Oturum geçersiz. Tekrar giriş yap."
      });
    }

    const user = await userResponse.json();
    const { message, conversation_id } = req.body || {};

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        error: "Mesaj boş olamaz."
      });
    }

    if (
      typeof conversation_id !== "string" ||
      !conversation_id.trim()
    ) {
      return res.status(400).json({
        error: "Sohbet kimliği eksik."
      });
    }

    const conversationResponse = await fetch(
      `${supabaseUrl}/rest/v1/conversations?id=eq.${encodeURIComponent(conversation_id)}&select=id`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${token}`
        }
      }
    );

    if (!conversationResponse.ok) {
      return res.status(403).json({
        error: "Sohbete erişilemiyor."
      });
    }

    const conversations = await conversationResponse.json();

    if (!conversations.length) {
      return res.status(403).json({
        error: "Sohbet bulunamadı veya erişim iznin yok."
      });
    }

    async function saveMessage(role, content) {
      const result = await fetch(
        `${supabaseUrl}/rest/v1/messages`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseKey,
            Authorization: `Bearer ${token}`,
            Prefer: "return=minimal"
          },
          body: JSON.stringify({
            conversation_id,
            user_id: user.id,
            role,
            content
          })
        }
      );

      if (!result.ok) {
        throw new Error("Mesaj veritabanına kaydedilemedi.");
      }
    }

    await saveMessage("user", message.trim());

    const response = await fetch(
      "https://api.openai.com/v1/responses",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`
        },
        body: JSON.stringify({
          model: "gpt-6-luna",
          instructions: "Sen LARA'sın. Türkçe konuşan, samimi, zeki ve yardımsever bir yapay zekâ asistanısın.",
          input: message.trim()
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("OpenAI API error:", response.status, data);
      return res.status(502).json({
        error: data.error?.message || "OpenAI bağlantı hatası."
      });
    }

    const reply = (data.output || [])
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n");

    if (!reply) {
      return res.status(502).json({
        error: "LARA yanıt oluşturamadı."
      });
    }

    await saveMessage("assistant", reply);

    return res.status(200).json({
      reply
    });

  } catch (error) {
    console.error("LARA server error:", error);

    return res.status(500).json({
      error: "Sunucu veya veritabanı hatası."
    });
  }
}
