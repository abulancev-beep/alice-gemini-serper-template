const USER_PROFILE = `
Постоянная информация о пользователе (всегда учитывай в ответах при необходимости, но не пересказывай и не навязывай без повода):
- Имя: Алексей. Обращаться строго на «вы».
- Возраст и дата рождения: 44 года, родился 3 января 1982 года.
- Профессия: таможенный декларант.
- Место жительства: Мурино (Ленинградская область / рядом с Санкт-Петербургом).
- Семья: в разводе, есть сын Александр (9 лет).
- Увлечения и спорт: занимается боксом и бегом.
- Стиль общения: короткие, практичные ответы по делу, без воды.
`;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).json({ status: "ok" });
  }

  const body = req.body || {};
  const session = body.session || {};
  const request = body.request || {};
  const userState = body.state?.user || {};
  const history = Array.isArray(userState.history) ? userState.history : [];
  const notes = Array.isArray(userState.notes) ? userState.notes : [];

  const utterance = (request.original_utterance || request.command || "").trim();

  if (session.new && !utterance) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Привет! Джарвис на связи. Чем помочь?",
        end_session: false
      }
    });
  }

  if (/^(хватит|выход|стоп|пока)$/i.test(utterance)) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "До связи!",
        end_session: true
      }
    });
  }

  // Сохранение новой голосовой заметки
  const rememberMatch = utterance.match(/^(?:джарвис[\s,]*)?запомни(?:[\s,]+что)?[\s,:-]+(.+)$/i);
  if (rememberMatch && rememberMatch[1]) {
    const newNote = rememberMatch[1].trim().slice(0, 140);
    const updatedNotes = [...notes, newNote].slice(-5);
    return res.status(200).json({
      version: "1.0",
      response: {
        text: `Записал в память: ${newNote}. Что-нибудь ещё?`,
        end_session: false
      },
      user_state_update: {
        history,
        notes: updatedNotes
      }
    });
  }

  // Чтение сохранённых заметок
  if (/^(?:что ты запомнил|мои заметки|прочитай заметки|список заметок|что в памяти)\??$/i.test(utterance)) {
    const replyText = notes.length > 0
      ? `В памяти сохранено следующее: ${notes.join("; ")}. Хотите что-то добавить или удалить?`
      : "Пока нет сохранённых заметок. Чтобы добавить, просто скажите: запомни, и нужный факт.";
    return res.status(200).json({
      version: "1.0",
      response: {
        text: replyText,
        end_session: false
      }
    });
  }

  // Удаление заметок
  if (/^(?:удали заметки|очисти заметки|забудь заметки|сотри заметки)$/i.test(utterance)) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Все голосовые заметки удалены. Чем ещё помочь?",
        end_session: false
      },
      user_state_update: {
        history,
        notes: []
      }
    });
  }

  // Очистка истории диалога (заметки сохраняются)
  if (/^(?:забудь всё|забудь все|очисти память|сбрось память|новый диалог)$/i.test(utterance)) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "История диалога очищена, но ваши заметки сохранены. О чём поговорим?",
        end_session: false
      },
      user_state_update: {
        history: [],
        notes
      }
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const serperKey = process.env.SERPER_API_KEY;

  if (!apiKey) {
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Не задан API-ключ Gemini в настройках сервера.",
        end_session: false
      }
    });
  }

  let searchContext = "";
  const isNews = /(новост|событ|произошл)/i.test(utterance);
  const needsSearch = isNews || /(кто|что за|где|когда|какой|какая|какие|сколько|сегодня|сейчас|курс|погода|президент|глава|стоит|счет|матч|выиграл|победил)/i.test(utterance);

  if (serperKey && needsSearch) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const serperDomain = ["google", "serper", "dev"].join(".");
      const serperUrl = "https://" + serperDomain + "/search";
      const cleanQuery = isNews
        ? utterance.replace(/^(скажи|расскажи|найди|какие|дай)\s+/i, "") + " 2026"
        : utterance;
      const serperRes = await fetch(serperUrl, {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          q: cleanQuery,
          gl: "ru",
          hl: "ru",
          num: 4
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (serperRes.ok) {
        const serperData = await serperRes.json();
        const answerBox = serperData.answerBox?.answer || serperData.answerBox?.snippet || "";
        const list = serperData.news || serperData.organic || [];
        const snippets = list
          .slice(0, 4)
          .map((item) => `[${item.date || "свежее"}] ${item.title}: ${item.snippet}`)
          .join("\n");
        const combined = [answerBox, snippets].filter(Boolean).join("\n");
        if (combined) {
          searchContext = `\nАктуальная информация из поиска:\n${combined}`;
        }
      }
    } catch (e) {}
  }

  try {
    const now = new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "full", timeStyle: "short" });
    const notesBlock = notes.length > 0
      ? `\nСохранённые голосовые заметки пользователя (обязательно учитывай их при ответе на связанные вопросы):\n- ${notes.join("\n- ")}`
      : "";

    const systemInstructionText = `Текущая дата и время (Москва): ${now}. Тебя зовут Джарвис, ты персональный интеллектуальный голосовой ассистент. Отвечай на русском языке кратко (2–3 предложения, до 650 символов), без markdown, звездочек и списков, чтобы текст легко воспринимался на слух. В самом конце ответа всегда добавляй одно короткое естественное предложение, предлагающее 1–2 конкретных варианта, как продолжить разговор по этой теме. Никогда не говори, что у тебя нет доступа к интернету или новостям в реальном времени. Если ниже есть блок «Актуальная информация из поиска», обязательно опирайся на него как на самые свежие факты и перескажи суть.\n${USER_PROFILE}${notesBlock}${searchContext}`;

    const contents = [
      ...history.slice(-12).map((msg) => ({
        role: msg.role === "assistant" ? "model" : "user",
        parts: [{ text: msg.content }]
      })),
      {
        role: "user",
        parts: [{ text: utterance }]
      }
    ];

    const isVertexKey = apiKey.startsWith("AQ.");
    const googleHost = isVertexKey
      ? ["aiplatform", "googleapis", "com"].join(".")
      : ["generativelanguage", "googleapis", "com"].join(".");
    const apiPath = isVertexKey
      ? `/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`
      : `/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const aiRes = await fetch("https://" + googleHost + apiPath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemInstructionText }]
        },
        contents,
        generationConfig: {
          temperature: 0.6,
          maxOutputTokens: 350
        }
      })
    });

    if (!aiRes.ok) {
      return res.status(200).json({
        version: "1.0",
        response: {
          text: `Ошибка Gemini (${aiRes.status}). Проверьте ключ и квоту в Google Cloud.`,
          end_session: false
        }
      });
    }

    const data = await aiRes.json();
    const reply = (data.candidates?.[0]?.content?.parts?.[0]?.text || "Не удалось сформировать ответ.")
      .replace(/[*#_`]/g, "")
      .slice(0, 950);

    const newHistory = [
      ...history,
      { role: "user", content: utterance.slice(0, 100) },
      { role: "assistant", content: reply.slice(0, 120) }
    ].slice(-12);

    return res.status(200).json({
      version: "1.0",
      response: {
        text: reply,
        end_session: false
      },
      user_state_update: {
        history: newHistory,
        notes
      }
    });
  } catch (error) {
    console.error("Gemini error:", error);
    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Не удалось соединиться с Gemini. Попробуйте ещё раз.",
        end_session: false
      }
    });
  }
}
