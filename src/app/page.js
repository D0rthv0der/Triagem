'use client';

import { useState, useEffect, useRef } from 'react';

export default function Home() {

  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  
  const [chatInput, setChatInput] = useState('');
  const [chatHistory, setChatHistory] = useState([
    { role: 'assistant', text: 'Olá! Sou a assistente de triagem do MedFlow. Para começarmos, qual é o seu nome completo?' }
  ]);
  const [isChatProcessing, setIsChatProcessing] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const recognitionRef = useRef(null);
  const finalTranscriptRef = useRef('');
  const currentTranscriptRef = useRef('');
  const shouldBeRecordingRef = useRef(false);
  const silenceTimerRef = useRef(null);
  
  const sendChatMessageRef = useRef(null);
  const chatContainerRef = useRef(null);

  const addToast = (message, type = 'error') => {
    const id = Date.now();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
  };
  
  const [patientsQueue, setPatientsQueue] = useState([
    // Mock initial patient
    {
      id: "P-1042",
      nome: "Maria Oliveira",
      idade: "68",
      cpf: "123.456.789-00",
      sintomas: ["dor torácica", "falta de ar"],
      duracao: "há 2 horas",
      alergias: [],
      gravidade: "Alta",
      resumo: "Possível evento cardíaco agudo.",
      acoes_imediatas: ["Realizar ECG imediatamente", "Verificar sinais vitais"]
    }
  ]);

  useEffect(() => {
    sendChatMessageRef.current = sendChatMessage;
  });

  // Auto-scroll chat
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [chatHistory, isChatProcessing, isProcessing]);

  useEffect(() => {
    const saved = localStorage.getItem('patientsQueue');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.length > 0) {
          setPatientsQueue(parsed);
        }
      } catch (e) {
        console.error('Failed to parse queue from local storage', e);
      }
    }
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem('patientsQueue', JSON.stringify(patientsQueue));
    }
  }, [patientsQueue, isLoaded]);

  useEffect(() => {
    // Initialize Speech Recognition
    if (typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = 'pt-BR';

      recognitionRef.current.onresult = (event) => {
        let interim = '';
        let final = '';
        
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result.isFinal) {
            final += result[0].transcript + ' ';
          } else {
            interim += result[0].transcript;
          }
        }
        
        if (final) {
          finalTranscriptRef.current += final;
        }
        
        const text = finalTranscriptRef.current + interim;
        currentTranscriptRef.current = text;
        setTranscript(text);

        // Limpar timer existente
        if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);

        // Detectar 2 segundos de silêncio para auto-enviar
        if (text.trim().length > 0) {
          silenceTimerRef.current = setTimeout(() => {
            if (shouldBeRecordingRef.current) {
              shouldBeRecordingRef.current = false;
              recognitionRef.current.stop();
              setIsRecording(false);
              if (sendChatMessageRef.current) {
                sendChatMessageRef.current(currentTranscriptRef.current, true);
              }
            }
          }, 2000);
        }
      };

      recognitionRef.current.onerror = (event) => {
        if (event.error === 'no-speech') return;
        console.error('Speech recognition error', event.error);
        setIsRecording(false);
        shouldBeRecordingRef.current = false;
      };
      
      recognitionRef.current.onend = () => {
        setIsRecording(false);
        
        // Se o navegador encerrou automaticamente (ex: silêncio nativo), envia.
        if (shouldBeRecordingRef.current) {
          shouldBeRecordingRef.current = false;
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          if (currentTranscriptRef.current.trim().length > 0) {
            if (sendChatMessageRef.current) {
              sendChatMessageRef.current(currentTranscriptRef.current, true);
            }
          }
        }
      };
    } else {
      console.warn("Speech Recognition API not supported in this browser.");
    }
  }, []);

  const toggleRecording = async () => {
    if (!recognitionRef.current) {
      addToast("Seu navegador não suporta a API de reconhecimento de voz. Use o Chrome ou Edge.", 'error');
      return;
    }

    if (isRecording) {
      shouldBeRecordingRef.current = false;
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      recognitionRef.current.stop();
      setIsRecording(false);
      
      if (currentTranscriptRef.current.trim().length > 0) {
        sendChatMessage(currentTranscriptRef.current, false);
      }
    } else {
      shouldBeRecordingRef.current = true;
      finalTranscriptRef.current = '';
      currentTranscriptRef.current = '';
      setTranscript(''); 
      try {
        recognitionRef.current.start();
        setIsRecording(true);
      } catch (e) {
        console.error("Could not start recording:", e);
      }
    }
  };

  const sendChatMessage = async (text, autoRestartVoice = false) => {
    if (!text.trim()) return;
    
    const newHistory = [...chatHistory, { role: 'user', text }];
    setChatHistory(newHistory);
    setChatInput('');
    setIsChatProcessing(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ history: newHistory })
      });
      const data = await res.json();
      if (!res.ok) {
        let errMsg = data.error;
        if (data.details && (data.details.includes('429') || data.details.includes('RESOURCE_EXHAUSTED'))) {
          errMsg = "Limite gratuito de IA atingido (muitas mensagens rápidas). Aguarde uns segundos e tente enviar de novo.";
        }
        throw new Error(errMsg);
      }

      let reply = data.reply;
      const isFinished = reply.includes('[FIM_DA_TRIAGEM]');
      reply = reply.replace('[FIM_DA_TRIAGEM]', '').trim();

      setChatHistory(prev => [...prev, { role: 'assistant', text: reply }]);

      if (isFinished) {
        const historyText = [...newHistory, { role: 'assistant', text: reply }]
          .map(m => `${m.role.toUpperCase()}: ${m.text}`)
          .join('\n');
        processTriage(historyText);
      } else if (autoRestartVoice) {
        // Auto-restart microphone for the next turn
        setTimeout(() => {
          shouldBeRecordingRef.current = true;
          finalTranscriptRef.current = '';
          currentTranscriptRef.current = '';
          setTranscript(''); 
          try {
            recognitionRef.current.start();
            setIsRecording(true);
          } catch (e) {
            console.error("Could not auto-restart recording:", e);
          }
        }, 500); // delay so the user reads the AI's question first
      }
    } catch (err) {
      console.error(err);
      addToast('Erro no chat.', 'error');
    } finally {
      setIsChatProcessing(false);
    }
  };

  const processTriage = async (chatHistoryText) => {
    setIsProcessing(true);

    try {
      const response = await fetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatHistoryText })
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.details ? `${err.error} Detalhes: ${err.details}` : err.error || 'Erro desconhecido');
      }

      const data = await response.json();
      
      const newPatient = {
        id: `P-${Math.floor(Math.random() * 9000) + 1000}`,
        nome: data.nome,
        idade: data.idade,
        cpf: data.cpf,
        ...data
      };

      setPatientsQueue(prev => {
        const updated = [newPatient, ...prev];
        const gravidadeScore = { "Alta": 3, "Média": 2, "Baixa": 1 };
        updated.sort((a, b) => (gravidadeScore[b.gravidade] || 0) - (gravidadeScore[a.gravidade] || 0));
        return updated;
      });
      setTranscript(''); 
      setChatHistory([
        { role: 'assistant', text: 'Triagem enviada com sucesso! Olá, sou a assistente MedFlow. Qual o nome completo do próximo paciente?' }
      ]);
    } catch (error) {
      console.error("Error processing triage:", error);
      addToast("Erro ao processar triagem: " + error.message, 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="logo">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>
          </svg>
          <span>MedFlow</span> SaaS
        </div>
        
        <nav className="nav-menu">
          <div className="nav-item active">
            Triagem IA
          </div>
        </nav>
      </aside>

      {/* Main Area */}
      <main className="main-content">
        <header className="header">
          <h1>Triagem Inteligente Integrada</h1>
          <p>Ouvindo o paciente e preenchendo a ficha automaticamente via IA.</p>
        </header>

        <div className="dashboard-grid">
          {/* Left Panel - Voice Capture */}
          <div className="triage-panel" style={{ padding: '24px' }}>
            <h2>Assistente de Triagem</h2>
            
            <div className="chat-box" ref={chatContainerRef}>
              {chatHistory.map((msg, index) => (
                <div key={index} className={`chat-message ${msg.role}`}>
                  <div className="chat-bubble">
                    {msg.text}
                  </div>
                </div>
              ))}
              {(isChatProcessing || isProcessing) && (
                <div className="chat-message assistant">
                  <div className="chat-bubble typing">
                    <span className="dot"></span><span className="dot"></span><span className="dot"></span>
                  </div>
                </div>
              )}
            </div>

            <div className="chat-input-area">
              <button 
                className={`mic-button-small ${isRecording ? 'recording' : ''}`}
                onClick={toggleRecording}
                disabled={isChatProcessing || isProcessing}
                title={isRecording ? "Parar e Enviar" : "Gravar Áudio"}
              >
                {isRecording ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" x2="12" y1="19" y2="22"></line></svg>
                )}
              </button>
              
              <div className="text-input-wrapper">
                {isRecording ? (
                  <div className="recording-status">Ouvindo... <span style={{opacity: 0.7}}>"{transcript}"</span></div>
                ) : (
                  <input 
                    type="text" 
                    placeholder="Digite a resposta do paciente..." 
                    value={chatInput}
                    onChange={e => setChatInput(e.target.value)}
                    onKeyDown={e => { if(e.key === 'Enter') sendChatMessage(chatInput) }}
                    disabled={isChatProcessing || isProcessing}
                  />
                )}
              </div>
              
              <button 
                className="btn-primary" 
                style={{ padding: '10px 16px', fontSize: '0.9rem' }}
                onClick={() => sendChatMessage(chatInput)}
                disabled={isChatProcessing || isProcessing || isRecording || !chatInput.trim()}
              >
                Enviar
              </button>
            </div>
          </div>

          {/* Right Panel - Queue */}
          <div className="queue-panel">
            <div className="queue-header">
              <div style={{display: 'flex', alignItems: 'center', gap: '12px'}}>
                <h2>Fila de Atendimento</h2>
                <span className="urgency-badge urgency-Alta">{patientsQueue.length} Aguardando</span>
              </div>
              <button 
                className="btn-secondary" 
                onClick={() => {
                  if (confirm("Tem certeza que deseja limpar a fila?")) {
                    setPatientsQueue([]);
                  }
                }}
              >
                Limpar Fila
              </button>
            </div>

            <div className="queue-list">
              {patientsQueue.map((patient, index) => (
                <div className="patient-card" key={`${patient.id}-${index}`}>
                  <div className="card-header">
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span className="patient-name" style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--text-main)' }}>{patient.nome || 'Paciente Desconhecido'}</span>
                      <span className="patient-meta" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        ID: {patient.id} • Idade: {patient.idade ? `${patient.idade} anos` : 'N/I'} {patient.cpf ? `• CPF: ${patient.cpf}` : ''}
                      </span>
                    </div>
                    <span className={`urgency-badge urgency-${patient.gravidade}`}>
                      {patient.gravidade}
                    </span>
                  </div>
                  
                  <div className="card-summary">
                    {patient.resumo}
                  </div>
                  
                  <div className="card-tags">
                    {patient.sintomas?.map(s => (
                      <span key={s} className="tag">{s}</span>
                    ))}
                    {patient.duracao && (
                      <span className="tag">⏳ {patient.duracao}</span>
                    )}
                    {patient.alergias?.map(a => (
                      <span key={a} className="tag tag-allergy">⚠️ Alergia: {a}</span>
                    ))}
                  </div>

                  {patient.acoes_imediatas && patient.acoes_imediatas.length > 0 && (
                    <div className="card-actions-list">
                      <strong>Ações Sugeridas:</strong>
                      <ul>
                        {patient.acoes_imediatas.map((acao, i) => (
                          <li key={i}>{acao}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div style={{ marginTop: '16px', display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button 
                      className="btn-secondary" 
                      style={{ fontSize: '0.8rem', padding: '6px 12px', display: 'flex', alignItems: 'center', gap: '6px' }}
                      onClick={() => {
                        const printWindow = window.open('', '_blank', 'height=600,width=800');
                        printWindow.document.write('<html><head><title>Prontuário - ' + patient.id + '</title>');
                        printWindow.document.write('<style>body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; padding: 40px; color: #000; line-height: 1.6; } h1 { border-bottom: 2px solid #333; padding-bottom: 10px; margin-bottom: 24px; } .row { margin-bottom: 12px; font-size: 15px; } .label { font-weight: 600; min-width: 120px; display: inline-block; }</style>');
                        printWindow.document.write('</head><body>');
                        printWindow.document.write('<h1>Ficha de Triagem - ' + (patient.nome || patient.id) + '</h1>');
                        printWindow.document.write('<div class="row"><span class="label">ID de Registro:</span> ' + patient.id + '</div>');
                        printWindow.document.write('<div class="row"><span class="label">Nome do Paciente:</span> ' + (patient.nome || 'Não informado') + '</div>');
                        printWindow.document.write('<div class="row"><span class="label">Idade:</span> ' + (patient.idade ? patient.idade + ' anos' : 'Não informada') + '</div>');
                        printWindow.document.write('<div class="row"><span class="label">CPF:</span> ' + (patient.cpf || 'Não informado') + '</div>');
                        printWindow.document.write('<div class="row" style="margin-top: 24px;"><span class="label">Gravidade:</span> <strong>' + patient.gravidade + '</strong></div>');
                        printWindow.document.write('<div class="row"><span class="label">Resumo:</span> ' + patient.resumo + '</div>');
                        printWindow.document.write('<div class="row"><span class="label">Sintomas:</span> ' + (patient.sintomas?.join(', ') || 'Nenhum') + '</div>');
                        printWindow.document.write('<div class="row"><span class="label">Duração:</span> ' + (patient.duracao || 'Não informada') + '</div>');
                        printWindow.document.write('<div class="row"><span class="label">Alergias:</span> ' + (patient.alergias?.length ? patient.alergias.join(', ') : 'Nenhuma') + '</div>');
                        if (patient.acoes_imediatas?.length > 0) {
                          printWindow.document.write('<div class="row"><span class="label">Ações Sugeridas:</span><ul style="margin-top: 8px;">');
                          patient.acoes_imediatas.forEach(acao => {
                            printWindow.document.write('<li>' + acao + '</li>');
                          });
                          printWindow.document.write('</ul></div>');
                        }
                        printWindow.document.write('<div style="margin-top: 40px; font-size: 12px; color: #666; text-align: center; border-top: 1px solid #ccc; padding-top: 10px;">Gerado via MedFlow SaaS - Triagem Inteligente</div>');
                        printWindow.document.write('</body></html>');
                        printWindow.document.close();
                        printWindow.focus();
                        setTimeout(() => { printWindow.print(); printWindow.close(); }, 250);
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
                      Imprimir
                    </button>
                    <button 
                      className="btn-secondary" 
                      style={{ fontSize: '0.8rem', padding: '6px 12px', display: 'flex', alignItems: 'center', gap: '6px' }}
                      onClick={() => {
                        const copyText = `Ficha de Triagem\nID: ${patient.id}\nNome: ${patient.nome || 'N/I'}\nIdade: ${patient.idade ? patient.idade + ' anos' : 'N/I'}\nCPF: ${patient.cpf || 'N/I'}\n\nGravidade: ${patient.gravidade}\nResumo: ${patient.resumo}\nSintomas: ${patient.sintomas?.join(', ')}\nDuração: ${patient.duracao || 'Não informada'}\nAlergias: ${patient.alergias?.length ? patient.alergias.join(', ') : 'Nenhuma'}\nAções Imediatas: ${patient.acoes_imediatas?.length ? patient.acoes_imediatas.join(', ') : 'Nenhuma'}`;
                        navigator.clipboard.writeText(copyText);
                        addToast('Prontuário copiado!', 'success');
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                      Copiar
                    </button>
                  </div>
                </div>
              ))}
              
              {patientsQueue.length === 0 && (
                <div style={{color: 'var(--text-muted)', textAlign: 'center', marginTop: '40px'}}>
                  A fila está vazia.
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Toasts */}
      <div className="toast-container">
        {toasts.map(toast => (
          <div key={toast.id} className={`toast ${toast.type}`}>
            {toast.type === 'error' && <span>❌</span>}
            {toast.type === 'warning' && <span>⚠️</span>}
            {toast.type === 'success' && <span>✅</span>}
            <span>{toast.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
