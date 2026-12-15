# Santa Scan para o painel da Ricoh MP 501

Cliente Android nativo de teste, com tela horizontal e API mínima 17. Usa somente a permissão de internet. A assinatura Android de teste não permite instalar diretamente no Smart Operation Panel. A Ricoh exige homologação e assinatura do fabricante. Consulte [a política sobre aplicativos no painel, página 9](https://www.ricoh.co.uk/media/18057_security_webinar_qa_brochure_tcm81-28075.pdf#page=9).

## Como usar

1. Atualize o servidor e o gateway conforme [o guia do servidor](../LEIA-ME.txt). O aplicativo acessa exclusivamente `https://santa-scan-gateway.suporte-santaprint.workers.dev/api/ricoh`. Uma instalação com outro domínio precisa ajustar a constante BASE de Gateway.java antes de compilar.
2. No ambiente de testes aprovado, entre com CNPJ, usuário e senha. Selecione pasta, tipo e, opcionalmente, outra conta da empresa.
3. Para iniciar pelo sistema, selecione **Digitalizar agora pela Ricoh**, confira o papel e toque em **Digitalizar e salvar**. O Windows aciona a máquina cadastrada por TWAIN, com NAPS2. O APK não inclui o SDK proprietário. Configure somente o equipamento desse painel.
4. Como alternativa, selecione **Scanner → Pasta** e use o código na digitalização nativa conforme o guia. Se o painel fechar o app ao alternar a tela, use o navegador no computador.
5. Confira o protocolo. Em caso de dúvida toque em **Verificar resultado** antes de repetir. O arquivo permanece no servidor. O app não baixa o PDF nem persiste as credenciais.

O acesso depende da cadeia de certificados do painel, de TLS 1.2 ou mais recente, da data correta e de conexão ao domínio configurado. As sessões expiram no servidor em 15 minutos. A interface encerra o acesso após dois minutos sem interação e permite dez minutos na etapa com código.

## Compilar para teste

Em Linux com Bash, OpenSSL, JDK 17 ou 21 e Android SDK Platform 35 com Build Tools 35.0.0, defina ANDROID_HOME e execute `bash embedded/ricoh/android/build.sh` na raiz do projeto. A saída é `release/SantaScan-Ricoh-MP501-0.1.0-teste.apk`.

O script gera uma chave de teste descartável por compilação, verifica o alinhamento e as assinaturas v1, v2 e v3. Compilações de teste diferentes não atualizam uma à outra. Para distribuição use o processo oficial de assinatura da Ricoh. Não guarde chaves no repositório.
