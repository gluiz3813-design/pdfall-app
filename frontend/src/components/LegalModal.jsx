/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Modal de Política de Privacidade (LGPD) e Termos de Uso. Conteúdo estático,
// aberto pelos links do rodapé. doc: 'privacidade' | 'termos'.
const CONTATO = 'contato@dayall.com.br';

function Privacidade() {
  return (
    <>
      <h2>Política de Privacidade</h2>
      <p className="legal-meta">PDFall — Dayall · Última atualização: julho de 2026</p>

      <p>
        Esta política explica quais dados o PDFall coleta, como usa e quais são os seus
        direitos, em conformidade com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018 — LGPD).
      </p>

      <h3>1. Quem é o controlador</h3>
      <p>O controlador dos dados é a <strong>Dayall</strong> (dayall.com.br). Dúvidas ou solicitações
        sobre seus dados: <a href={`mailto:${CONTATO}`}>{CONTATO}</a>.</p>

      <h3>2. Seus arquivos ficam no seu navegador</h3>
      <p>
        Ponto mais importante: <strong>os PDFs e imagens que você abre no PDFall são processados
        100% no seu próprio navegador</strong> — a imposição, a sangria, a conversão de cores e tudo
        mais acontece localmente. <strong>Esses arquivos NÃO são enviados para nossos servidores nem
        para terceiros.</strong> A única exceção é se você anexar um print ao “Reportar um problema”:
        aí a imagem que você escolher é enviada para podermos analisar o bug.
      </p>

      <h3>3. Dados que coletamos</h3>
      <ul>
        <li><strong>Ao criar conta:</strong> e-mail, nome, finalidade de uso (pessoal ou empresa) e,
          se empresa, o nome dela.</li>
        <li><strong>Ao usar as ferramentas logado:</strong> suas automações e modelos salvos (para
          sincronizar entre dispositivos).</li>
        <li><strong>Reporte de bug (opcional):</strong> o texto e a imagem que você enviar, mais
          dados técnicos do navegador para diagnóstico.</li>
        <li><strong>Preferências locais:</strong> tema e modelos ficam salvos no seu navegador
          (localStorage), não no servidor.</li>
      </ul>

      <h3>4. Para que usamos</h3>
      <ul>
        <li>Criar e autenticar sua conta.</li>
        <li>Salvar e sincronizar suas automações.</li>
        <li>Enviar e-mails da conta (confirmação de cadastro e recuperação de senha).</li>
        <li>Corrigir problemas que você reportar e melhorar o produto.</li>
      </ul>

      <h3>5. Com quem compartilhamos (operadores)</h3>
      <p>Usamos prestadores que tratam dados em nosso nome, apenas para operar o serviço:</p>
      <ul>
        <li><strong>Supabase</strong> — autenticação e banco de dados (conta e automações).</li>
        <li><strong>Resend</strong> — envio dos e-mails da conta.</li>
        <li><strong>Vercel</strong> — hospedagem do site.</li>
      </ul>
      <p>Não vendemos seus dados nem os usamos para publicidade.</p>

      <h3>6. Seus direitos (LGPD)</h3>
      <p>Você pode, a qualquer momento, solicitar: acesso aos seus dados, correção, exclusão,
        portabilidade e informações sobre o tratamento. Para exercer, escreva para{' '}
        <a href={`mailto:${CONTATO}`}>{CONTATO}</a>. Você mesmo pode excluir a conta e as automações
        pela própria ferramenta.</p>

      <h3>7. Retenção e segurança</h3>
      <p>Mantemos seus dados enquanto sua conta existir. Ao excluir a conta, os dados associados são
        removidos. Adotamos medidas técnicas para proteger as informações, incluindo controle de
        acesso por regras no banco de dados.</p>

      <h3>8. Alterações</h3>
      <p>Podemos atualizar esta política. Mudanças relevantes serão comunicadas no próprio site.</p>
    </>
  );
}

function Termos() {
  return (
    <>
      <h2>Termos de Uso</h2>
      <p className="legal-meta">PDFall — Dayall · Última atualização: julho de 2026</p>

      <h3>1. O que é o PDFall</h3>
      <p>O PDFall é uma ferramenta de pré-impressão para PDF (imposição, sangria, marcas de corte,
        booklet, repetição, conversão de cores e fontes) que roda no seu navegador. Ao usar o
        serviço, você concorda com estes termos.</p>

      <h3>2. Conferência antes de imprimir</h3>
      <p>
        <strong>Você é responsável por conferir o arquivo final antes de enviar para impressão.</strong>
        O PDFall é uma ferramenta de apoio: apesar de todo o cuidado com a fidelidade, recomendamos
        sempre revisar medidas, cores, marcas e sangria no resultado (por exemplo, no Acrobat) antes
        de produzir. A conversão vetorial para CMYK não converte imagens raster nem gradientes, e a
        conversão de fontes para curvas cobre fontes embutidas — a própria ferramenta avisa esses
        casos.
      </p>

      <h3>3. Sua conta e seu conteúdo</h3>
      <p>Você é responsável por manter a segurança da sua conta e pelo conteúdo dos arquivos que
        processa, garantindo que tem os direitos necessários sobre eles. Os arquivos são processados
        no seu navegador e não são enviados aos nossos servidores.</p>

      <h3>4. Uso permitido</h3>
      <p>Não use o serviço para fins ilícitos, para violar direitos de terceiros ou para tentar
        comprometer a segurança e o funcionamento da plataforma.</p>

      <h3>5. Propriedade intelectual</h3>
      <p>O PDFall, sua marca e seu código pertencem à Dayall. Estes termos não transferem qualquer
        direito sobre a ferramenta. Você mantém todos os direitos sobre os seus arquivos.</p>

      <h3>6. Serviço “como está” e limitação de responsabilidade</h3>
      <p>O serviço é fornecido “como está”, sem garantias de disponibilidade ininterrupta ou de
        adequação a um fim específico. Na máxima extensão permitida em lei, a Dayall não se
        responsabiliza por perdas decorrentes do uso, incluindo custos de reimpressão — reforçando a
        importância da conferência do item 2.</p>

      <h3>7. Alterações e lei aplicável</h3>
      <p>Podemos atualizar estes termos e o serviço. O uso continuado após mudanças significa
        concordância. Estes termos são regidos pelas leis do Brasil.</p>

      <h3>8. Contato</h3>
      <p>Dúvidas: <a href={`mailto:${CONTATO}`}>{CONTATO}</a>.</p>
    </>
  );
}

export default function LegalModal({ doc, onClose }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="legal-modal" onClick={e => e.stopPropagation()}>
        <button className="auth-close" onClick={onClose} title="Fechar" aria-label="Fechar">×</button>
        <div className="legal-body">
          {doc === 'termos' ? <Termos /> : <Privacidade />}
        </div>
        <div className="legal-actions">
          <button className="btn-primary" onClick={onClose}>Entendi</button>
        </div>
      </div>
    </div>
  );
}
