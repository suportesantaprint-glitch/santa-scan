# Controles da implantação PostgreSQL

## Identidade e isolamento

- O CNPJ localiza a empresa; não funciona como senha. CNPJ e usuário são normalizados e validados no servidor.
- Senhas de 12 a 256 caracteres usam scrypt, salt aleatório e comparação em tempo constante. Contas não são criadas pelo formulário público.
- O login usa limites compartilhados no PostgreSQL por conta e IP. A senha incorreta não revela dados da empresa ou do usuário.
- Tokens de sessão são aleatórios; o banco guarda apenas SHA-256. Duração máxima: oito horas. O navegador guarda o token na sessão da aba.
- Cada requisição consulta o usuário ativo e seu vínculo com a empresa. Troca ou redefinição de senha elimina as sessões; suspensão e revogação de equipamento são verificadas imediatamente.
- A empresa da sessão determina todos os caminhos e consultas. IDs enviados pelo navegador não substituem essa empresa. Consultas usam parâmetros SQL.
- Papéis e decisões de processo são verificados no servidor. Auditor não altera registros. O usuário não altera seu próprio papel/status pela interface.

## Documentos, arquivos e histórico

- JSON de registros usa validação Ajv e rejeita campos desconhecidos. Identidade do autor, data, atribuição de tarefas e prazo são determinados/validados no servidor.
- Operações compostas usam transações e bloqueio da empresa, evitando duas reservas ou versões incompatíveis. O Pool usa o mesmo cliente durante a transação.
- Arquivos ficam fora da raiz pública, em nomes físicos aleatórios. Download exige sessão ou link HMAC curto. O servidor impede percorrer diretórios ou referenciar arquivo de outra empresa.
- Upload usa autorização de um uso, válida por dez minutos, com tamanho esperado, hash do arquivo real e associação ao documento. Download temporário expira em cinco minutos.
- Logs e recibos de leitura são imutáveis, inclusive por triggers PostgreSQL. Recibos exigem confirmação explícita, versão e hash atuais; registrar novamente é idempotente.
- Aprovação de exclusão exige administrador, estado de retenção apropriado e confirmação da interface. Uma fila persistente permite repetir a remoção física se o disco estiver temporariamente indisponível.
- O agendador é idempotente para avisos e revisão de documentos vencidos. Não exclui automaticamente por vencimento do prazo.

## Captura e rede

- Pareamento expira em quinze minutos e recebe apenas um PDF de até 3 MiB; o consumo é atômico. Segredo é verificado antes do parsing do corpo.
- Credenciais de multifuncional são individuais e armazenadas como hash. A listagem não devolve tokens ou hashes; o segredo novo é mostrado uma vez.
- A API escuta em loopback. PostgreSQL não é publicado no túnel. O gateway encaminha para serviço VPC fixo, sem URL de destino escolhida pelo cliente.
- Proxy Vercel e Worker compartilham segredo de gateway protegido. Links temporários de arquivo são a exceção pública e continuam validados pela API.
- A configuração local tem ACLs restritas. Senhas, `.env`, arquivos de clientes e tokens do túnel não são incluídos na entrega.

## Limites e homologação

O painel Konica usa cookies HttpOnly/Secure em HTTPS, CSRF no login e nas operações, sessão separada de até 15 minutos e upload de 10 minutos vinculado ao usuário/empresa. O PDF de até 50 MiB vai ao gateway com capacidade temporária, sem passar pelo corpo Vercel. Pasta/permissão e campos obrigatórios são conferidos no servidor. Arquivo, metadados, versão, auditoria e recibo são publicados em transação; concorrência ou repetição não duplicam o documento. A sessão é revogada após salvar. Se o reconhecimento de COMMIT for perdido, o código verifica referências antes de remover o arquivo. Sem banco acessível, preserva o arquivo privado para revisão em vez de arriscar apagar um documento salvo.

Este modo autentica o funcionário/setor e não atesta criptograficamente a origem física do scanner. O log identifica recebimento pelo painel. Não grava senha ou token no armazenamento JavaScript do equipamento. O navegador e a política da multifuncional também devem impedir gravação de senhas. O gateway remove a indicação de proxy/IP fornecida por visitantes diretos do painel.

O OCR envia conteúdo ao Gemini configurado no servidor; habilite apenas conforme a política de tratamento de documentos da empresa. Aceites demonstrativos não assinam o PDF com certificado digital. O core Java não substitui SDK e homologação do fabricante.

Os testes usam um motor PostgreSQL PGlite local em memória; faltam testes na instalação PostgreSQL Windows, túnel e equipamentos reais. Workers VPC é beta. Backups, restauração, monitoramento, certificados de assinatura dos executáveis e capacidade do servidor precisam ser homologados no ambiente do cliente.

Os diretórios Firebase e a prévia Neon preservados no repositório são integrações legadas/separadas. Suas regras não controlam a nova API. Não reaproveite credenciais antigas sem um plano explícito de migração.
