import { useState, type FormEvent } from 'react';
import { meetupCategories, type ClubRecord } from './types.ts';

interface FormProps {
  pending: boolean;
  submit: (body: object) => Promise<void>;
}

function readField(data: FormData, name: string) {
  return String(data.get(name) ?? '').trim();
}

function campusDate(value: string) {
  return new Date(value + '+05:30');
}

export function MeetupForm({ pending, submit }: FormProps) {
  const [error, setError] = useState('');

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = readField(data, 'title');
    const location = readField(data, 'location');
    const date = campusDate(readField(data, 'meetupAt'));
    if (title.length < 3 || location.length < 2) {
      setError('Enter a title and a meeting place.');
      return;
    }
    if (!Number.isFinite(date.getTime()) || date <= new Date()) {
      setError('Choose a future date and time in IST.');
      return;
    }
    setError('');
    void submit({
      title,
      location,
      category: readField(data, 'category'),
      meetupAt: date.toISOString(),
      maxPeople: Number(readField(data, 'maxPeople')),
      notes: readField(data, 'notes') || undefined,
    });
  }

  return (
    <form className="events-form" onSubmit={onSubmit} aria-labelledby="create-meetup-heading">
      <h2 id="create-meetup-heading">Create a meetup</h2>
      <div className="events-form-grid">
        <label>Meetup title <input name="title" required minLength={3} maxLength={120} /></label>
        <label>Category
          <select name="category" required>
            {meetupCategories.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <label>Meeting place <input name="location" required minLength={2} maxLength={140} /></label>
        <label>Date and time (IST) <input type="datetime-local" name="meetupAt" required /></label>
        <label>Group size (including you) <input type="number" name="maxPeople" min={2} max={50} defaultValue={6} required /></label>
        <label className="events-form-wide">Notes (optional) <textarea name="notes" rows={3} maxLength={400} /></label>
      </div>
      {error && <p role="alert" className="events-error">{error}</p>}
      <button type="submit" className="events-button" disabled={pending}>{pending ? 'Creating…' : 'Create meetup'}</button>
    </form>
  );
}

interface EventFormProps extends FormProps {
  clubs: ClubRecord[];
}

export function EventForm({ clubs, pending, submit }: EventFormProps) {
  const [external, setExternal] = useState(false);
  const [error, setError] = useState('');

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = readField(data, 'title');
    const venue = readField(data, 'venue');
    const description = readField(data, 'description');
    const start = campusDate(readField(data, 'startsAt'));
    const end = campusDate(readField(data, 'endsAt'));
    const registrationUrl = readField(data, 'registrationUrl');
    if (title.length < 3 || venue.length < 2 || description.length < 5) {
      setError('Enter a title, venue, and description.');
      return;
    }
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || end <= new Date()) {
      setError('Choose a future end time that is after the start time.');
      return;
    }
    if ((external || registrationUrl) && !/^https?:\/\//i.test(registrationUrl)) {
      setError('Enter a registration link starting with https:// or http://.');
      return;
    }
    setError('');
    void submit({
      title, venue, description,
      clubId: readField(data, 'clubId') || undefined,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      capacity: Number(readField(data, 'capacity')),
      isInternalRegistration: !external,
      registrationUrl: registrationUrl || undefined,
    });
  }

  return (
    <form className="events-form" onSubmit={onSubmit} aria-labelledby="publish-event-heading">
      <h2 id="publish-event-heading">Publish a campus event</h2>
      <div className="events-form-grid">
        <label>Event title <input name="title" required minLength={3} maxLength={140} /></label>
        <label>Club (optional)
          <select name="clubId">
            <option value="">No club</option>
            {clubs.map((club) => <option key={club.id} value={club.id}>{club.name}</option>)}
          </select>
        </label>
        <label>Venue <input name="venue" required minLength={2} maxLength={140} /></label>
        <label>Seat capacity <input name="capacity" type="number" min={1} max={10000} required /></label>
        <label>Starts (IST) <input name="startsAt" type="datetime-local" required /></label>
        <label>Ends (IST) <input name="endsAt" type="datetime-local" required /></label>
        <label>Registration method
          <select name="registrationMethod" onChange={(event) => setExternal(event.target.value === 'external')}>
            <option value="vitsy">Reserve seats on VITSY</option>
            <option value="external">Use an external registration link</option>
          </select>
        </label>
        <label>Registration link{external ? '' : ' (optional)'}
          <input name="registrationUrl" type="url" required={external} />
        </label>
        <label className="events-form-wide">Description <textarea name="description" rows={3} minLength={5} maxLength={1000} required /></label>
      </div>
      {error && <p role="alert" className="events-error">{error}</p>}
      <button type="submit" className="events-button" disabled={pending}>{pending ? 'Publishing…' : 'Publish event'}</button>
    </form>
  );
}
