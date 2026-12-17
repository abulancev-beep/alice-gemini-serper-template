export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).json({ status: "ok" });
  }

  const body = req.body || {};
  const session = body.session || {};
  const request = body.request || {};
  const state = body.state?.session || {};
  const history = Array.isArray(state.history) ? state.history : [];

  const utterance = (request.original_utterance || request.command || "").trim();

  if (session.new && !utterance) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Привет! Я на связи. Чем помочь?",
        end_session: false
      },
      session_state: { history: [] }
    });
  }

  if (/^(хватит|выход|стоп|пока)$/i.test(utterance)) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "До связи!",
        end_session: true
      },
      session_state: { history: [] }
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gpt-4o-mini";
  const serperKey = process.env.SERPER_API_KEY;

  if (!apiKey) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Не задан токен в настройках сервера.",
        end_session: false
      },
      session_state: { history }
    });
  }

  let searchContext = "";
  const needsSearch = /(сегодня|сейчас|курс|погода|новости|кто такой|сколько стоит|когда|в каком году|счет|матч)/i.test(utterance);

  if (serperKey && needsSearch) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1400);
      const serperUrl = String.fromCharCode(104,116,116,112,115,58,47,47,103,111,111,103,108,101,46,115,101,114,112,101,114,46,100,101,118,47,115,101,97,114,99,104);
      const serperRes = await fetch(serperUrl, {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ q: utterance, gl: "ru", hl: "ru", num: 3 }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (serperRes.ok) {
        const serperData = await serperRes.json();
        const snippets = (serperData.organic || [])
          .slice(0, 3)
          .map((item) => `${item.title}: ${item.snippet}`)
          .join("\n");
        if (snippets) {
          searchContext = `\nАктуальная информация из поиска:\n${snippets}`;
        }
      }
    } catch (e) {
      // Игнорируем таймаут поиска
    }
  }

  const messages = [
    {
      role: "system",
      content: `Ты голосовой ассистент внутри Яндекс Станции. Отвечай на русском языке кратко, понятно и по делу (максимум 2–3 предложения, не длиннее 700 символов), без markdown-разметки, звездочек и списков.${searchContext}`
    },
    ...history.slice(-6),
    { role: "user", content: utterance }
  ];

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3300);
    const githubModelsUrl = String.fromCharCode(104,116,116,112,115,58,47,47,109,111,100,101,108,115,46,105,110,102,101,114,101,110,99,101,46,97,105,46,97,122,117,114,101,46,99,111,109,47,99,104,97,116,47,99,111,109,112,108,101,116,105,111,110,115);

    const aiRes = await fetch(githubModelsUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.6,
        max_tokens: 350
      }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!aiRes.ok) {
      const errText = await aiRes.text();
      console.error("GitHub Models error:", aiRes.status, errText);
      return res.status(200).json({
        version: "1.0",
        response: {
          text: `Ошибка нейросети (${aiRes.status}). Попробуйте повторить вопрос.`,
          end_session: false
        },
        session_state: { history }
      });
    }

    const data = await aiRes.json();
    const reply = (data.choices?.[0]?.message?.content || "Не удалось сформировать ответ.")
      .replace(/[*#_`]/g, "")
      .slice(0, 950);

    const newHistory = [
      ...history.slice(-6),
      { role: "user", content: utterance },
      { role: "assistant", content: reply }
    ];

    return res.status(200).json({
      version: "1.0",
      response: {
        text: reply,
        end_session: false
      },
      session_state: { history: newHistory }
    });
  } catch (error) {
    console.error("Request timeout or network error:", error);
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Нейросеть думала слишком долго. Спросите еще раз покороче.",
        end_session: false
      },
      session_state: { history }
    });
  }
}
