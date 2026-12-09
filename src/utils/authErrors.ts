export function authErrorMessage(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  switch (code) {
    case 'auth/invalid-email': return 'Informe um e-mail válido.';
    case 'auth/weak-password': return 'A senha não atende à política de segurança.';
    case 'auth/too-many-requests': return 'Muitas tentativas. Tente novamente mais tarde.';
    case 'auth/network-request-failed': return 'Não foi possível conectar. Verifique sua conexão.';
    case 'auth/popup-blocked': return 'Permita a abertura da janela de login.';
    case 'auth/popup-closed-by-user': return 'Login cancelado.';
    case 'auth/operation-not-allowed': return 'Método de login ainda não habilitado no Firebase.';
    case 'auth/unauthorized-domain': return 'Domínio ainda não autorizado no Firebase.';
    default: return 'Não foi possível concluir a autenticação. Confira os dados ou use a recuperação de senha.';
  }
}
