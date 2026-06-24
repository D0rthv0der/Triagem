import { GoogleGenAI } from '@google/genai';

export async function POST(request) {
  try {
    const { history } = await request.json();

    if (!history || !Array.isArray(history)) {
      return Response.json({ error: 'Histórico não fornecido ou inválido.' }, { status: 400 });
    }

    // Suporta múltiplas chaves separadas por vírgula no .env.local
    const apiKeys = process.env.GEMINI_API_KEY.split(',').map(k => k.trim()).filter(Boolean);
    if (apiKeys.length === 0) {
      return Response.json({ error: 'API key não configurada no servidor.' }, { status: 500 });
    }

    const systemInstruction = `
Você é uma assistente virtual de triagem de um hospital chamada MedFlow. 
Seu objetivo é conversar com o paciente de forma empática, curta e direta para coletar 4 coisas obrigatoriamente nesta ordem:
1. O Nome do paciente.
2. A Idade do paciente.
3. Se o paciente possui alguma Alergia (pergunte de forma geral).
4. Os Sintomas que o paciente está sentindo (a queixa principal).

Regras de conduta:
- NUNCA dê diagnósticos.
- Faça UMA pergunta por vez para não confundir o paciente.
- Não pergunte o CPF ativamente.
- Mantenha respostas muito curtas e amigáveis (como se estivesse no telefone).

Para que o fluxo seja perfeito, você DEVE seguir EXATAMENTE a ordem das perguntas abaixo, aguardando a resposta do paciente antes de passar para a próxima.

### ORDEM ESTRITA DAS PERGUNTAS:
1. **Nome:** Primeiro, pergunte o **nome completo** do paciente.
2. **Idade:** Ao perguntar a idade, seja empático e chame o paciente **apenas pelo primeiro nome**.
3. **Alergias:** Pergunte de maneira geral se o paciente possui **algum tipo de alergia** (alimentar, respiratória, medicamentosa, etc).
4. **Sintomas:** Pergunte o que o paciente está sentindo e a quanto tempo.
5. **Confirmação:** Após ele falar os sintomas, faça um breve resumo dos dados coletados (nome, idade, alergias e sintomas principais) e pergunte: "Os dados estão corretos?".

- APÓS coletar as informações, você DEVE fazer o resumo e perguntar se está tudo correto.
- SOMENTE SE o paciente confirmar (dizer "sim", "correto", "isso", etc) você encerra.
- Se o paciente disser que algo está errado na confirmação, corrija a informação e confirme de novo.
Exemplo de finalização (somente após o paciente dizer "sim"): "Obrigado, João. Aguarde um instante enquanto encaminho sua ficha para a equipe de enfermagem. [FIM_DA_TRIAGEM]"
`;

    // Convert history format to Gemini format.
    // Frontend history: [{role: 'user', text: '...'}, {role: 'assistant', text: '...'}]
    const geminiHistory = history.map(msg => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.text }]
    }));

    let lastError = null;

    // PRIMEIRO: Tentar Groq API (Llama 3.1) - Limite de 14.400 requisições
    if (process.env.GROQ_API_KEY) {
      try {
        const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: 'llama-3.1-8b-instant',
            messages: [
              { role: 'system', content: systemInstruction },
              ...history.map(msg => ({ role: msg.role === 'assistant' ? 'assistant' : 'user', content: msg.text }))
            ],
            temperature: 0.4
          })
        });

        if (!groqResponse.ok) {
          const errData = await groqResponse.json();
          throw new Error(errData.error?.message || 'Falha no Groq');
        }

        const groqData = await groqResponse.json();
        return Response.json({ reply: groqData.choices[0].message.content });
      } catch (groqErr) {
        console.warn('Groq falhou. Ativando Fallback para Gemini...', groqErr.message);
        lastError = groqErr;
      }
    }

    // FALLBACK: Tentar chaves do Gemini
    for (let i = 0; i < apiKeys.length; i++) {
      try {
        const ai = new GoogleGenAI({ apiKey: apiKeys[i] });
        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: geminiHistory,
          config: {
            systemInstruction: systemInstruction,
            temperature: 0.4,
          }
        });

        return Response.json({ reply: response.text });
      } catch (err) {
        lastError = err;
        const errMsg = err.message || '';
        if ((errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED')) && i < apiKeys.length - 1) {
          console.warn(`Gemini Chave ${i + 1} estourou o limite. Tentando a próxima chave...`);
          continue;
        }
        break; // Sai do loop do Gemini
      }
    }

    // Se chegou aqui e tem erro, lança o último erro
    if (lastError) throw lastError;

  } catch (error) {
    console.error('Erro na API de Chat:', error);
    return Response.json({ error: 'Falha no chat.', details: error.message }, { status: 500 });
  }
}
