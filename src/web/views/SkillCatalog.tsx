import { useEffect, useState } from 'react';
import { api, type CatalogOption, type SkillCatalogView } from '../api.ts';
import { Segmented } from '../ui.tsx';

const ALL = 'todas';

/**
 * El catálogo de skills por función: una tarjeta por entrada con sus instrucciones creativas, separadas de las
 * capacidades del motor que pide, los formatos donde se ofrece y por qué no en el resto. El ejemplo es local:
 * explorar no llama a Claude.
 */
export function SkillCatalog() {
  const [catalog, setCatalog] = useState<SkillCatalogView | null>(null);
  const [category, setCategory] = useState(ALL);
  const [error, setError] = useState('');

  useEffect(() => {
    api<SkillCatalogView>('/catalogo')
      .then(setCatalog)
      .catch((failure) => setError((failure as Error).message));
  }, []);

  const shown = catalog?.options.filter((option) => category === ALL || option.category === category) ?? [];
  const label = (id: string) => catalog?.categories.find((candidate) => candidate.id === id)?.label ?? id;

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Catálogo de skills</h1>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
      </header>
      {catalog && (
        <div className="scroll">
          <div className="catalog-filter">
            <Segmented
              value={category}
              options={[{ value: ALL, label: 'Todas' }, ...catalog.categories.map(({ id, label }) => ({ value: id, label }))]}
              onChange={setCategory}
            />
          </div>
          {shown.length === 0 && (
            <p className="empty">
              {catalog.options.length === 0
                ? 'El catálogo está vacío. Cada entrada es una carpeta en catalogo/ del workspace con su SKILL.md y su ejemplo.'
                : 'No hay skills de esta función.'}
            </p>
          )}
          <div className="catalog-cards">
            {shown.map((option) => (
              <Card key={option.path} option={option} category={label(option.category)} installed={catalog.capabilities} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Card({
  option,
  category,
  installed,
}: {
  option: CatalogOption;
  category: string;
  installed: SkillCatalogView['capabilities'];
}) {
  const [example, setExample] = useState(false);
  const src = `/api/catalogo/${encodeURIComponent(option.id)}/ejemplo`;
  const parameters = Object.entries(option.parameters);
  const offered = (format: string) => (option.executable as string[]).includes(format);
  return (
    <article className="catalog-card" aria-label={option.id}>
      <header>
        <b>{option.id}</b>
        <span className="muted">v{option.version || '—'}</span>
        <div className="spacer" />
        <span className="pill">{category}</span>
      </header>
      <p>{option.description}</p>
      <p className="muted">
        Procedencia: {option.origin || '—'} · Licencia: {option.license || '—'}
      </p>
      <div className="catalog-formats">
        {option.formats.map((format) => (
          <span key={format} className={`pill ${offered(format) ? 'active' : 'blocked'}`}>
            {format}: {offered(format) ? 'se ofrece' : 'no ejecutable'}
          </span>
        ))}
      </div>
      <details>
        <summary>Instrucciones creativas</summary>
        <pre className="catalog-text">{option.instructions}</pre>
      </details>
      <div>
        <h3>Capacidades del motor</h3>
        <ul>
          {option.capabilities.map((id) => {
            const adapter = installed.find((capability) => capability.id === id);
            return (
              <li key={id}>
                {id}: {adapter ? `instalada para ${adapter.formats.join(', ')}` : 'no instalada'}
              </li>
            );
          })}
        </ul>
      </div>
      {parameters.length > 0 && (
        <div>
          <h3>Parámetros</h3>
          <ul>
            {parameters.map(([key, value]) => (
              <li key={key}>
                {key}: {value}
              </li>
            ))}
          </ul>
        </div>
      )}
      {option.reasons.length > 0 && (
        <ul className="error-text" aria-label="Motivos">
          {option.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {option.example && (
        <button type="button" onClick={() => setExample(!example)}>
          {example ? 'Ocultar ejemplo' : 'Ver ejemplo'}
        </button>
      )}
      {example &&
        (/\.mp4$/i.test(option.example) ? (
          <video className="catalog-example" src={src} controls muted playsInline />
        ) : (
          <img className="catalog-example" src={src} alt={`Ejemplo de ${option.id}`} />
        ))}
    </article>
  );
}
