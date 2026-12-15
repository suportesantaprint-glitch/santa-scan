# Santa Embedded — API de integração

Primeira etapa: cadastro de multifuncionais e autorização de captura vinculada ao equipamento. O app web para o navegador de bizhub esta em `konica/`, sem homologacao fisica universal. Adaptadores de SDK/OEM permanecem dependentes do fabricante.

## Fluxo

1. Administrador cadastra nome, fabricante e modelo em Captura OCR / Santa Embedded.
2. Copia a credencial individual (ID e segredo) uma única vez. Guardar em armazenamento seguro do equipamento; revogar se houver suspeita de vazamento.
3. Operador autenticado seleciona equipamento ativo e gera código de captura temporário. O código contém origem HTTPS, ID de sessão e segredo de sessão separados por barra vertical.
4. Adaptador de painel obtém PDF do SDK homologado e envia PUT para /api/capture/inbox/{id}, com Content-Type application/pdf e cabeçalhos X-Capture-Secret, X-Embedded-Device e X-Embedded-Secret. Não armazenar segredos em logs.
5. O operador recebe o PDF na fila OCR e revisa pasta e tipo antes de publicar.

A sessão expira em 15 minutos, aceita um único upload e fica vinculada ao operador, workspace e equipamento. Limite inicial: 3 MiB. Credenciais são armazenadas no servidor somente como hashes. Equipamentos revogados não podem iniciar novas sessões ou enviar PDFs em sessões pendentes. Listagem não retorna segredos ou hashes.

## Próximas etapas

- Definir primeiro modelo de multifuncional e obter o SDK, documentação e licenças oficiais aplicáveis.
- Implementar adaptador de painel com armazenamento seguro, autenticação do operador, seleção de destinos, digitalização ADF/duplex, erros e testes físicos.
- Melhorar o pareamento no painel (sem digitar segredos longos), upload de lotes grandes, auditoria operacional e rotação de credenciais.
- Não distribuir a integração como aplicativo embarcado até homologação por fabricante e modelo.


## Núcleo Java para adaptadores

O diretório `java/` contém uma biblioteca independente de SDKs proprietários: `CaptureClient` (HTTPS, credenciais e código de sessão), `PanelScanner` (contrato de captura física) e `PanelCapture` (coordenação com confirmação do operador). O servidor HTTPS deve ser configurado pelo administrador; um código de outro domínio/porta é rejeitado. Não segue redirecionamentos nem desabilita a validação de certificados. O CI compila para Java 8 e executa testes de contrato com transporte simulado.

O JAR é uma biblioteca, **não** um aplicativo instalável HyPAS. A versão Java suportada pelo equipamento, APIs de scanner, armazenamento seguro e empacotamento devem ser confirmados com o SDK oficial. A documentação do fabricante indica que o acesso ao SDK depende do programa de desenvolvedores e aprovação da Kyocera: https://www.kyoceradocumentsolutions.eu/en/products/developers-partner-programme.html

O adaptador oficial deverá implementar `PanelScanner.scan`, retornar um PDF, garantir a seleção do operador e configurar a credencial individual em armazenamento seguro. Não registrar o código de pareamento, segredo do dispositivo ou conteúdo dos PDFs. Não repetir automaticamente uploads de resultado incerto.
