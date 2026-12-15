import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { UserRole } from '../types/santaScan';

export const roleNames: Record<UserRole, string> = {
  admin: 'Administrador', gestor: 'Gestor', operador: 'Operador', auditor: 'Consulta e auditoria',
};
export const roleDescriptions: Record<UserRole, string> = {
  admin: 'Gerencia usuários, configurações e documentos da empresa.',
  gestor: 'Organiza documentos e decide as aprovações atribuídas ao seu perfil.',
  operador: 'Adiciona, organiza e atualiza documentos.',
  auditor: 'Consulta documentos e histórico, sem alterar os registros.',
};
export function formatCnpj(value: string) {
  const clean = value.replace(/[.\/\s-]/g, '');
  return /^[A-Za-z0-9]{12}[0-9]{2}$/.test(clean)
    ? clean.toUpperCase().replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5')
    : value;
}
export function PageHeading({ eyebrow, title, description, action }: {
  eyebrow?: string; title: string; description: string; action?: React.ReactNode;
}) {
  return <div className="page-heading">
    <div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h2>{title}</h2><p>{description}</p></div>
    {action && <div className="shrink-0">{action}</div>}
  </div>;
}
export function Dialog({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    ref.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key !== 'Tab') return;
      const nodes = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') || [])];
      const first = nodes[0], last = nodes.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keydown); previous?.focus(); };
  }, []);
  return <div className="dialog-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} className="dialog-panel">
      <div className="flex items-center justify-between gap-4 mb-6"><h2 id={id} className="text-xl font-semibold">{title}</h2><button type="button" aria-label="Fechar janela" className="icon-button" onClick={onClose}><X size={20} /></button></div>
      {children}
    </div>
  </div>;
}
