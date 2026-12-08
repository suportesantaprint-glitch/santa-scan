import {
  createDocumentRecord,
  createDocumentType,
  createFolder,
  createRetentionPolicy,
  createSignatureRequest,
  createWorkflowDefinition,
  startWorkflowInstance,
} from './santaScanService';
import { computeStringSha256 } from '../utils/blobStore';
import { DocumentRecord } from '../types/santaScan';

export async function seedCorporateWorkspace(params: {
  workspaceId: string;
  userId: string;
  userName: string;
  userEmail: string;
}): Promise<void> {
  const { workspaceId, userId, userName, userEmail } = params;

  // 1. Retention Policies (Tabela de Temporalidade)
  const retFiscal = await createRetentionPolicy({
    workspaceId,
    code: 'TMP-FIS-05',
    name: 'Documentos Fiscais e Tributários',
    currentYears: 2,
    intermediateYears: 3,
    finalDestination: 'eliminacao',
    legalBasis: 'Art. 173 CTN e Ajuste SINIEF 07/05 (5 anos)',
    ownerId: userId,
    ownerName: userName,
  });

  const retContrato = await createRetentionPolicy({
    workspaceId,
    code: 'TMP-JUR-10',
    name: 'Contratos Corporativos e Aditivos',
    currentYears: 5,
    intermediateYears: 5,
    finalDestination: 'guarda_permanente',
    legalBasis: 'Código Civil Art. 205 e Compliance Contratual',
    ownerId: userId,
    ownerName: userName,
  });

  const retRh = await createRetentionPolicy({
    workspaceId,
    code: 'TMP-RH-30',
    name: 'Prontuário e Folha Trabalhista',
    currentYears: 5,
    intermediateYears: 25,
    finalDestination: 'eliminacao',
    legalBasis: 'CLT / FGTS Lei 8.036/90 e eSocial',
    ownerId: userId,
    ownerName: userName,
  });

  // 2. Folders (Armários GED)
  const fldFinanceiro = await createFolder({
    workspaceId,
    name: '01. Financeiro & Fiscal',
    parentId: '',
    department: 'Financeiro',
    retentionPolicyId: retFiscal,
    accessRoles: ['admin', 'gestor', 'operador', 'auditor'],
    ownerId: userId,
    ownerName: userName,
  });

  const fldJuridico = await createFolder({
    workspaceId,
    name: '02. Jurídico & Contratos',
    parentId: '',
    department: 'Jurídico',
    retentionPolicyId: retContrato,
    accessRoles: ['admin', 'gestor', 'auditor'],
    ownerId: userId,
    ownerName: userName,
  });

  const fldRh = await createFolder({
    workspaceId,
    name: '03. Recursos Humanos',
    parentId: '',
    department: 'RH',
    retentionPolicyId: retRh,
    accessRoles: ['admin', 'gestor', 'operador'],
    ownerId: userId,
    ownerName: userName,
  });

  // 3. Document Types with custom Index Schemas
  const dtNfe = await createDocumentType({
    workspaceId,
    code: 'NFE',
    name: 'Nota Fiscal Eletrônica',
    description: 'Notas fiscais de serviços ou mercadorias capturadas via OCR.',
    retentionPolicyId: retFiscal,
    fields: [
      { key: 'cnpj_emitente', label: 'CNPJ Emitente', type: 'text', required: true },
      { key: 'numero_nf', label: 'Número NF', type: 'text', required: true },
      { key: 'valor_total', label: 'Valor Total (R$)', type: 'currency', required: true },
      { key: 'data_emissao', label: 'Data de Emissão', type: 'date', required: true },
      { key: 'centro_custo', label: 'Centro de Custo', type: 'text', required: false },
    ],
    ownerId: userId,
    ownerName: userName,
  });

  const dtContrato = await createDocumentType({
    workspaceId,
    code: 'CTR',
    name: 'Contrato Corporativo',
    description: 'Contratos de fornecimento, SLA, locação e prestação de serviços.',
    retentionPolicyId: retContrato,
    fields: [
      { key: 'razao_social', label: 'Razão Social Contraparte', type: 'text', required: true },
      { key: 'cnpj_cpf', label: 'CNPJ / CPF', type: 'text', required: true },
      { key: 'valor_mensal', label: 'Valor Mensal (R$)', type: 'currency', required: false },
      { key: 'data_vencimento', label: 'Vigência Até', type: 'date', required: true },
    ],
    ownerId: userId,
    ownerName: userName,
  });

  const dtFolha = await createDocumentType({
    workspaceId,
    code: 'FOL',
    name: 'Holerite / Dossiê Colaborador',
    description: 'Documentos admissionais, exames periódicos e recibos de pagamento.',
    retentionPolicyId: retRh,
    fields: [
      { key: 'colaborador', label: 'Nome do Colaborador', type: 'text', required: true },
      { key: 'cpf', label: 'CPF', type: 'text', required: true },
      { key: 'competencia', label: 'Competência', type: 'text', required: true },
    ],
    ownerId: userId,
    ownerName: userName,
  });

  // 4. Workflows (BPM Templates)
  const wfPagamentoId = await createWorkflowDefinition({
    workspaceId,
    code: 'BPM-FIN-01',
    name: 'Aprovação de Nota Fiscal e Pagamento',
    description: 'Conferência fiscal, validação do gestor de centro de custo e liberação financeira.',
    docTypeId: dtNfe,
    steps: [
      { order: 1, name: 'Conferência Fiscal OCR', assigneeRole: 'operador', slaHours: 8, requireComment: false },
      { order: 2, name: 'Aprovação Gestor de Área', assigneeRole: 'gestor', slaHours: 24, requireComment: true },
      { order: 3, name: 'Liberação Financeira Final', assigneeRole: 'admin', slaHours: 12, requireComment: true },
    ],
    ownerId: userId,
    ownerName: userName,
  });

  await createWorkflowDefinition({
    workspaceId,
    code: 'BPM-JUR-02',
    name: 'Revisão Jurídica e Coleta de Assinaturas',
    description: 'Análise de cláusulas, aprovação da diretoria e envio para assinatura eletrônica.',
    docTypeId: dtContrato,
    steps: [
      { order: 1, name: 'Parecer Jurídico', assigneeRole: 'gestor', slaHours: 48, requireComment: true },
      { order: 2, name: 'Homologação Diretoria', assigneeRole: 'admin', slaHours: 24, requireComment: true },
    ],
    ownerId: userId,
    ownerName: userName,
  });

  // 5. Sample Documents
  const sha1 = await computeStringSha256('NF-004892-TECHCLOUD');
  const doc1Id = await createDocumentRecord({
    workspaceId,
    folderId: fldFinanceiro,
    docTypeId: dtNfe,
    docTypeName: 'Nota Fiscal Eletrônica',
    code: 'GED-2026-0041',
    title: 'NF-e 004892 · Infraestrutura Cloud & Backup Corporativo',
    fileName: 'NFe_004892_TechCloud.pdf',
    mimeType: 'application/pdf',
    fileSize: 248320,
    ocrText:
      'DANFE DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRONICA Nº 004892 SÉRIE 1. EMITENTE: TECHCLOUD SERVIÇOS DIGITAIS LTDA CNPJ 27.845.120/0001-44. DESTINATÁRIO: SANTA PRINT CORPORATIVO. VALOR TOTAL DOS SERVIÇOS: R$ 8.450,00. CENTRO DE CUSTO: TI-INFRA. EMISSÃO: 05/12/2026.',
    summary: 'Nota fiscal de serviços de infraestrutura cloud e backup corporativo referente à competência vigente.',
    metadata: {
      cnpj_emitente: '27.845.120/0001-44',
      numero_nf: '004892',
      valor_total: 'R$ 8.450,00',
      data_emissao: '2026-12-05',
      centro_custo: 'TI-INFRA',
    },
    tags: ['fiscal', 'cloud', 'ti', 'mensalidade'],
    status: 'indexado',
    retentionUntil: '2031-12-05',
    sha256: sha1,
    ownerId: userId,
    ownerName: userName,
  });

  const sha2 = await computeStringSha256('CTR-2026-OUTSOURCING-019');
  const doc2Id = await createDocumentRecord({
    workspaceId,
    folderId: fldJuridico,
    docTypeId: dtContrato,
    docTypeName: 'Contrato Corporativo',
    code: 'GED-2026-0042',
    title: 'Contrato de Outsourcing de Impressão e Digitalização #019/2026',
    fileName: 'Contrato_Outsourcing_019_2026.pdf',
    mimeType: 'application/pdf',
    fileSize: 512900,
    ocrText:
      'CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE OUTSOURCING DE IMPRESSÃO E GESTÃO DOCUMENTAL Nº 019/2026. CONTRATANTE: SANTA PRINT MATRIZ. CONTRATADA: ALFA EQUIPAMENTOS CORPORATIVOS S.A. CNPJ 45.112.900/0001-12. VIGÊNCIA: 36 MESES. VALOR MENSAL ESTIMADO: R$ 14.200,00.',
    summary: 'Contrato corporativo de locação de multifuncionais de alta produção com SLA de 4 horas.',
    metadata: {
      razao_social: 'Alfa Equipamentos Corporativos S.A.',
      cnpj_cpf: '45.112.900/0001-12',
      valor_mensal: 'R$ 14.200,00',
      data_vencimento: '2029-12-01',
    },
    tags: ['contrato', 'outsourcing', 'juridico'],
    status: 'aprovado',
    retentionUntil: 'Guarda Permanente',
    sha256: sha2,
    ownerId: userId,
    ownerName: userName,
  });

  const sha3 = await computeStringSha256('FOL-2026-11-ADMISSIONAL');
  await createDocumentRecord({
    workspaceId,
    folderId: fldRh,
    docTypeId: dtFolha,
    docTypeName: 'Holerite / Dossiê Colaborador',
    code: 'GED-2026-0043',
    title: 'Dossiê Admissional & ASO · Mariana Ribeiro (Analista GED)',
    fileName: 'Dossie_Admissional_Mariana_Ribeiro.pdf',
    mimeType: 'application/pdf',
    fileSize: 189400,
    ocrText:
      'ATESTADO DE SAÚDE OCUPACIONAL (ASO) E FICHA DE REGISTRO DE EMPREGADO. COLABORADORA: MARIANA RIBEIRO DA SILVA. CPF: 389.412.550-09. CARGO: ANALISTA DE GESTÃO DOCUMENTAL. ADMISSÃO: 01/11/2026. APTA PARA A FUNÇÃO.',
    summary: 'Kit admissional completo com ficha de registro, termo de confidencialidade LGPD e ASO.',
    metadata: {
      colaborador: 'Mariana Ribeiro da Silva',
      cpf: '389.412.550-09',
      competencia: '11/2026',
    },
    tags: ['rh', 'admissao', 'lgpd'],
    status: 'arquivado',
    retentionUntil: '2056-11-01',
    sha256: sha3,
    ownerId: userId,
    ownerName: userName,
  });

  // 6. Start 1 BPM Instance & 1 Signature Request
  const doc1Stub = {
    id: doc1Id,
    workspaceId,
    folderId: fldFinanceiro,
    docTypeId: dtNfe,
    docTypeName: 'Nota Fiscal Eletrônica',
    code: 'GED-2026-0041',
    title: 'NF-e 004892 · Infraestrutura Cloud & Backup Corporativo',
    fileName: 'NFe_004892_TechCloud.pdf',
    mimeType: 'application/pdf',
    fileSize: 248320,
    ocrText: '',
    summary: '',
    metadata: {},
    tags: [],
    version: 1,
    status: 'indexado',
    checkedOutBy: '',
    checkedOutByName: '',
    retentionUntil: '2031-12-05',
    signatureStatus: 'nao_requerida',
    sha256: sha1,
    ownerId: userId,
    ownerName: userName,
  } as DocumentRecord;

  await startWorkflowInstance({
    workspaceId,
    workflow: {
      id: wfPagamentoId,
      workspaceId,
      code: 'BPM-FIN-01',
      name: 'Aprovação de Nota Fiscal e Pagamento',
      description: '',
      docTypeId: dtNfe,
      active: true,
      steps: [
        { order: 1, name: 'Conferência Fiscal OCR', assigneeRole: 'operador', slaHours: 8, requireComment: false },
        { order: 2, name: 'Aprovação Gestor de Área', assigneeRole: 'gestor', slaHours: 24, requireComment: true },
        { order: 3, name: 'Liberação Financeira Final', assigneeRole: 'admin', slaHours: 12, requireComment: true },
      ],
      ownerId: userId,
    },
    docRecord: doc1Stub,
    priority: 'alta',
    initialComment: 'Nota fiscal capturada via OCR e encaminhada para conferência fiscal.',
    requesterId: userId,
    requesterName: userName,
  });

  const doc2Stub = {
    id: doc2Id,
    workspaceId,
    folderId: fldJuridico,
    docTypeId: dtContrato,
    docTypeName: 'Contrato Corporativo',
    code: 'GED-2026-0042',
    title: 'Contrato de Outsourcing de Impressão e Digitalização #019/2026',
    fileName: 'Contrato_Outsourcing_019_2026.pdf',
    mimeType: 'application/pdf',
    fileSize: 512900,
    ocrText: '',
    summary: '',
    metadata: {},
    tags: [],
    version: 1,
    status: 'aprovado',
    checkedOutBy: '',
    checkedOutByName: '',
    retentionUntil: 'Guarda Permanente',
    signatureStatus: 'nao_requerida',
    sha256: sha2,
    ownerId: userId,
    ownerName: userName,
  } as DocumentRecord;

  await createSignatureRequest({
    workspaceId,
    docRecord: doc2Stub,
    signatureType: 'icp_brasil_a1',
    signers: [
      {
        name: userName,
        email: userEmail,
        roleTitle: 'Diretor Contratante',
        signed: false,
        signedAt: '',
        signatureHash: '',
      },
    ],
    requesterId: userId,
    requesterName: userName,
  });
}
