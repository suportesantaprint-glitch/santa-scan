import type { ReactNode } from 'react';
import './style.css';
export const metadata = {title:'Santa Scan · Homologação',description:'Ambiente de validação com dados de teste'};
export default function Layout({children}:{children:ReactNode}){return <html lang="pt-BR"><body>{children}</body></html>;}
