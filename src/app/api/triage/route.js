import { GoogleGenAI } from '@google/genai';

export async function POST(request) {
  try {
    const { chatHistoryText } = await request.json();

    if (!chatHistoryText) {
      return Response.json({ error: 'Nenhum histórico fornecido.' }, { status: 400 });
    }

    // Suporta múltiplas chaves separadas por vírgula
    const apiKeys = process.env.GEMINI_API_KEY.split(',').map(k => k.trim()).filter(Boolean);
    if (apiKeys.length === 0) {
      return Response.json({ error: 'API key não configurada no servidor.' }, { status: 500 });
    }

    const systemInstruction = `
Você é um assistente médico de triagem altamente especializado.
Sua tarefa é ler o histórico de uma conversa de triagem e extrair as seguintes informações em formato JSON estrito:
1. "nome": Nome do paciente (se não foi dito, null).
2. "idade": Idade do paciente, ex "45" ou "2 meses" (se não foi dita, null).
3. "cpf": CPF se foi dito, senão null.
4. "sintomas": Uma lista (array de strings) com os sintomas mencionados.
5. "duracao": O tempo que os sintomas estão ocorrendo. Se não mencionado, retorne null.
6. "alergias": Uma lista de alergias mencionadas. Se nenhuma, retorne lista vazia [].
7. "gravidade": O nível de urgência com base nos sintomas E na idade do paciente. Valores permitidos: "Baixa", "Média", "Alta".
8. "resumo": Um resumo clínico super curto de uma frase sobre o paciente.
9. "acoes_imediatas": Uma lista (array de strings) de ações imediatas recomendadas para a equipe de enfermagem. Se nenhuma, retorne lista vazia [].

IMPORTANTE: O texto fornecido é uma transcrição de chat. Leia tudo, ignore as perguntas da assistente e foque nas respostas do paciente. Responda APENAS com o JSON. Não adicione markdown (\`\`\`json) ou texto extra.
`;

    let responseText = null;
    let lastError = null;

    // PRIMEIRO: Tentar Groq API (Llama 3.1) - Limite 14.400 requisições
    if (!responseText && process.env.GROQ_API_KEY) {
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
              { role: 'user', content: chatHistoryText }
            ],
            response_format: { type: 'json_object' },
            temperature: 0.1
          })
        });

        if (!groqResponse.ok) {
          const errData = await groqResponse.json();
          throw new Error(errData.error?.message || 'Falha no Groq');
        }

        const groqData = await groqResponse.json();
        responseText = groqData.choices[0].message.content;
      } catch (groqErr) {
        console.warn('Groq Triage falhou. Ativando Fallback para Gemini...', groqErr.message);
        lastError = groqErr;
      }
    }

    // FALLBACK: Tentar chaves do Gemini
    if (!responseText) {
      for (let i = 0; i < apiKeys.length; i++) {
        try {
          const ai = new GoogleGenAI({ apiKey: apiKeys[i] });
          const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: chatHistoryText,
            config: {
              systemInstruction: systemInstruction,
              responseMimeType: "application/json",
              temperature: 0.1,
            }
          });

          responseText = response.text;
          break; // Sucesso, sai do loop
        } catch (err) {
          lastError = err;
          const errMsg = err.message || '';
          if ((errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED')) && i < apiKeys.length - 1) {
            console.warn(`Triage: Gemini Chave ${i + 1} estourou o limite. Tentando a próxima chave...`);
            continue;
          }
          break;
        }
      }
    }

    if (!responseText && lastError) throw lastError;

    const resultText = responseText;
    
    // Safety parsing in case it still returned markdown
    let parsedJson;
    try {
      parsedJson = JSON.parse(resultText);
    } catch (e) {
      // Try to clean markdown
      const cleaned = resultText.replace(/```json/g, '').replace(/```/g, '').trim();
      parsedJson = JSON.parse(cleaned);
    }

    return Response.json(parsedJson);

  } catch (error) {
    console.error('Erro na API de Triagem:', error);
    return Response.json({ error: 'Falha ao processar a triagem com IA.', details: error.message }, { status: 500 });
  }
}
