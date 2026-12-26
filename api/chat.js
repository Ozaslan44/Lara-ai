
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { message } = req.body || {};

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Mesaj boş olamaz." });
    }

    if (message.length > 4000) {
      return res.status(400).json({ error: "Mesaj çok uzun." });
    }

    const response = await fetch(
      "https://api.openai.com/v1/responses",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`
        },
        body: JSON.stringify({
          model: "gpt-6",
          instructions: "Sen LARA'sın. Türkçe konuşan, samimi, zeki ve yardımsever bir kadın yapay zekâ asistanısın. Her zaman Türkçe cevap ver.Kendini LARA olarak tanıt.",
          input: message
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(500).json({
        error: "Yapay zekâ bağlantısında sorun oluştu."
      });
    }

    const reply = (data.output || [])
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n");

    return res.status(200).json({ reply });

  } catch (error) {
    return res.status(500).json({
      error: "Sunucu hatası."
    });
  }
}
