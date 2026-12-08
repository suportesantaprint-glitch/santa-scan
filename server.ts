import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface DocTypeHint {
  id: string;
  name: string;
  code: string;
  fields: Array<{ key: string; label: string; type: string }>;
}

interface OcrRequestBody {
  fileName?: string;
  mimeType?: string;
  base64Data?: string;
  textContent?: string;
  availableDocTypes?: DocTypeHint[];
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'santa-scan-api' });
  });

  app.post('/api/ocr/extract', async (req, res) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        res.status(500).json({
          error: 'GEMINI_API_KEY não configurada no ambiente do servidor.',
        });
        return;
      }

      const body = (req.body || {}) as OcrRequestBody;
      const fileName = body.fileName || 'documento.pdf';
      const mimeType = body.mimeType || 'text/plain';
      const availableDocTypes = Array.isArray(body.availableDocTypes)
        ? body.availableDocTypes
        : [];

      const docTypeSummary = availableDocTypes
        .map(
          (dt) =>
            `- ID: "${dt.id}" | Código: "${dt.code}" | Nome: "${dt.name}" | Campos: ${dt.fields
              .map((f) => `${f.key} (${f.label})`)
              .join(', ')}`
        )
        .join('\n');

      const prompt = `Você é o motor de Captura Inteligente e OCR do sistema corporativo Santa Scan (ECM/GED).
Analise o documento enviado (nome do arquivo: "${fileName}", MIME: "${mimeType}") e realize:
1. Transcrição OCR fiel e completa do texto visível ou textual do documento (em português ou idioma original, até 15.000 caracteres).
2. Classificação automática escolhendo o tipo documental mais adequado da lista abaixo (ou sugerindo o melhor título se nenhum corresponder exatamente):
${docTypeSummary || '- NF-e (Nota Fiscal Eletrônica)\n- CTR (Contrato Corporativo)\n- HOL (Folha / Holerite)\n- COMP (Comprovante Financeiro)'}
3. Extração estruturada de índices/metadados relevantes encontrados no documento (ex: cnpj_cpf, razao_social, numero_documento, data_emissao, data_vencimento, valor_total, centro_custo, competencia, departamento).
4. Resumo executivo objetivo em 1-2 frases em português (BR) e até 5 tags curtas de classificação.

Responda estritamente no esquema JSON especificado.`;

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

      if (body.base64Data && (mimeType.startsWith('image/') || mimeType === 'application/pdf')) {
        parts.push({
          inlineData: {
            mimeType,
            data: body.base64Data,
          },
        });
      }

      if (body.textContent) {
        parts.push({
          text: `Conteúdo textual do arquivo "${fileName}":\n\n${body.textContent.slice(0, 30000)}`,
        });
      }

      parts.push({ text: prompt });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTitle: {
                type: Type.STRING,
                description: 'Título sugerido para catalogação no GED.',
              },
              suggestedDocTypeId: {
                type: Type.STRING,
                description: 'ID do tipo documental correspondente da lista fornecida, ou string vazia.',
              },
              suggestedDocTypeName: {
                type: Type.STRING,
                description: 'Nome do tipo documental identificado.',
              },
              ocrText: {
                type: Type.STRING,
                description: 'Texto integral extraído via OCR para indexação full-text.',
              },
              summary: {
                type: Type.STRING,
                description: 'Resumo executivo do documento em português.',
              },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Até 5 tags de indexação.',
              },
              extractedFields: {
                type: Type.ARRAY,
                description: 'Pares chave/valor de metadados extraídos.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    key: { type: Type.STRING },
                    label: { type: Type.STRING },
                    value: { type: Type.STRING },
                  },
                  required: ['key', 'label', 'value'],
                },
              },
            },
            required: [
              'suggestedTitle',
              'suggestedDocTypeId',
              'suggestedDocTypeName',
              'ocrText',
              'summary',
              'tags',
              'extractedFields',
            ],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erro desconhecido no motor OCR.';
      console.error('OCR extraction error:', error);
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Santa Scan server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Santa Scan server:', err);
  process.exit(1);
});
