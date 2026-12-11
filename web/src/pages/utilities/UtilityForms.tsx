import { useState, type FormEvent, type ReactNode } from 'react';
import { categories, conditions, textField } from './data.ts';

export type UtilitySection = 'lost-found' | 'marketplace' | 'collaborators';

export const createLabels = {
  'lost-found': 'Report an item',
  marketplace: 'Post a listing',
  collaborators: 'Post a project',
} as const;

function CategorySelect() {
  return (
    <label>Category
      <select name="category" required defaultValue="">
        <option value="" disabled>Choose a category</option>
        {categories.map(([key, title]) => <option value={key} key={key}>{title}</option>)}
      </select>
    </label>
  );
}

function ReportFields() {
  return <>
    <label>Report type
      <select name="kind">
        <option value="LOST">I lost an item</option>
        <option value="FOUND">I found an item</option>
      </select>
    </label>
    <CategorySelect />
    <label>Where on campus? (optional) <input name="locationNote" maxLength={200} /></label>
    <label>When? (IST, optional) <input name="occurredAt" type="datetime-local" /></label>
  </>;
}

function ListingFields({ exchange, setExchange }: { exchange: boolean; setExchange: (value: boolean) => void }) {
  return <>
    <label>Listing type
      <select name="listingKind" value={exchange ? 'exchange' : 'sale'} onChange={(event) => setExchange(event.target.value === 'exchange')}>
        <option value="sale">Sell or give away</option>
        <option value="exchange">Exchange</option>
      </select>
    </label>
    <CategorySelect />
    {!exchange && <label>Asking price (₹) <input type="number" name="priceInr" min={0} max={200000} step={1} required /></label>}
    <label>Condition
      <select name="condition" defaultValue="GOOD">
        {conditions.map(([key, title]) => <option value={key} key={key}>{title}</option>)}
      </select>
    </label>
  </>;
}

function ProjectFields() {
  return <>
    <label>Project domain <input name="domain" placeholder="e.g. Robotics" required minLength={2} maxLength={50} /></label>
    <label>Target team size <input type="number" name="teamSizeMax" min={2} max={20} defaultValue={4} required /></label>
    <label className="utility-wide">Skills needed (comma-separated)
      <input name="skills" placeholder="e.g. Python, CAD, electronics" required maxLength={400} />
    </label>
  </>;
}

interface CreateProps {
  section: UtilitySection;
  pending: boolean;
  requestFailure?: string;
  submit: (data: object, photo?: File) => void;
  cancel: () => void;
}

export function UtilityCreateForm({ section, pending, requestFailure, submit, cancel }: CreateProps) {
  const [error, setError] = useState('');
  const [exchange, setExchange] = useState(false);
  const [photo, setPhoto] = useState<File>();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = textField(form, 'title');
    const description = textField(form, 'description');
    if (title.length < 3 || description.length < 5) {
      setError('Enter a title and a description.');
      return;
    }
    setError('');
    const common = { title, description };
    if (section === 'collaborators') {
      const skillsNeeded = textField(form, 'skills').split(',').map((skill) => skill.trim()).filter(Boolean);
      if (!skillsNeeded.length || skillsNeeded.length > 12 || skillsNeeded.some((skill) => skill.length > 80)) {
        setError('List 1 to 12 skills, each up to 80 characters.');
        return;
      }
      submit({ ...common, domain: textField(form, 'domain'), skillsNeeded, teamSizeMax: Number(textField(form, 'teamSizeMax')) });
      return;
    }

    const item = { ...common, category: textField(form, 'category'), imageUrl: textField(form, 'imageUrl') || undefined };
    if (section === 'marketplace') {
      submit({ ...item, priceInr: exchange ? 0 : Number(textField(form, 'priceInr')), condition: textField(form, 'condition'), isExchange: exchange });
      return;
    }
    const campusTime = textField(form, 'occurredAt');
    const date = campusTime ? new Date(campusTime + '+05:30') : null;
    if (date && !Number.isFinite(date.getTime())) {
      setError('Enter a valid date and time.');
      return;
    }
    submit(
      { ...item, kind: textField(form, 'kind'), locationNote: textField(form, 'locationNote') || undefined, occurredAt: date?.toISOString() },
      photo,
    );
  }

  return (
    <form className="utility-form" aria-label={createLabels[section]} onSubmit={onSubmit}>
      <div className="utility-row utility-spread">
        <h2>{createLabels[section]}</h2>
        <button className="utility-link-button" type="button" disabled={pending} onClick={cancel}>Cancel</button>
      </div>
      <fieldset className="utility-fields" disabled={pending}>
        <label className="utility-wide">Title <input name="title" required minLength={3} maxLength={120} /></label>
        {section === 'lost-found' && <ReportFields />}
        {section === 'marketplace' && <ListingFields exchange={exchange} setExchange={setExchange} />}
        {section === 'collaborators' && <ProjectFields />}
        <label className="utility-wide">Description <textarea name="description" required rows={3} minLength={5} maxLength={800} /></label>
        {section === 'marketplace' && <label className="utility-wide">Photo link (optional) <input name="imageUrl" type="url" /></label>}
        {section === 'lost-found' && <label className="utility-wide">
          Photo (optional)
          <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setPhoto(event.target.files?.[0])} />
          <small>JPEG, PNG, or WebP up to 5 MB. The photo is visible to anyone viewing the report.</small>
        </label>}
      </fieldset>
      {(error || requestFailure) && <p className="utility-error" role="alert">{error || requestFailure}</p>}
      <button className="utility-button" type="submit" disabled={pending}>{pending ? 'Posting…' : createLabels[section]}</button>
    </form>
  );
}

interface MessageProps {
  title: string;
  disclosure: ReactNode;
  pending: boolean;
  submit: (message: string) => void;
  cancel: () => void;
}

export function UtilityMessageForm({ title, disclosure, pending, submit, cancel }: MessageProps) {
  const [error, setError] = useState('');
  return (
    <form aria-label={title} className="utility-message" onSubmit={(event) => {
      event.preventDefault();
      const message = textField(new FormData(event.currentTarget), 'message');
      if (message.length < 2) {
        setError('Enter a short message before sending.');
        return;
      }
      setError('');
      submit(message);
    }}>
      <p>{disclosure}</p>
      <label>Message <textarea name="message" rows={3} required minLength={2} maxLength={500} disabled={pending} /></label>
      {error && <p className="utility-error" role="alert">{error}</p>}
      <div className="utility-row">
        <button className="utility-button" type="submit" disabled={pending}>{pending ? 'Sending…' : title}</button>
        <button className="utility-link-button" type="button" disabled={pending} onClick={cancel}>Cancel</button>
      </div>
    </form>
  );
}
