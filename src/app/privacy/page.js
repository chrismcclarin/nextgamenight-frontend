import { Heading } from '../../components/ui/Heading';

export const metadata = {
  title: 'Privacy Policy — Next Game Night',
};

export default function PrivacyPolicy() {
  return (
    <div className="max-w-3xl mx-auto px-edge-page py-16">
      <Heading level={1} size="display" className="text-content-primary mb-2">Privacy Policy</Heading>
      <p className="text-sm text-content-muted mb-10">Last updated: April 2026</p>

      <div className="prose prose-gray max-w-none space-y-8 text-content-secondary leading-relaxed">

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">What we collect</Heading>
          <p>
            When you sign in with Google, we receive your name, email address, and profile picture
            from your Google account. We store this to identify you within the app.
          </p>
          <p className="mt-3">
            If you choose to enable SMS notifications, we also collect and store your mobile phone
            number along with a record of your opt-in (the date you consented and which notification
            types you enabled).
          </p>
          <p className="mt-3">
            Everything else we store is data you create yourself: groups you form, events you
            schedule, games you log, reviews you write, and availability you submit.
          </p>
        </section>

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">How we use your data</Heading>
          <p>
            Your data is used only to make the app work for you and your group. We use it to:
          </p>
          <ul className="list-disc list-inside mt-3 space-y-1">
            <li>Show you your groups, events, and game history</li>
            <li>Let group members see shared schedules and game logs</li>
            <li>Send availability reminder emails when your group schedules a game night</li>
          </ul>
          <p className="mt-3">
            We do not sell your data, share it with third parties for advertising, or use it
            for any purpose beyond operating this app.
          </p>
        </section>

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">Google Calendar integration</Heading>
          <p>
            If you choose to connect your Google Calendar, we request access to read your calendar
            data and create or manage calendar events. Specifically, we use the following Google API scopes:
          </p>
          <ul className="list-disc list-inside mt-3 space-y-1">
            <li><strong>calendar.readonly</strong> — to read your free/busy times and display them on group availability heatmaps</li>
            <li><strong>calendar.events</strong> — to sync game night events to your Google Calendar</li>
          </ul>
          <p className="mt-3">
            Your Google Calendar data is used solely to power the scheduling features within this app.
            We access only the calendar information needed to show your availability to your group
            and to sync events you create.
          </p>
          <p className="mt-3">
            <strong>We do not share, transfer, or disclose your Google user data to any third party.</strong>{' '}
            Your Google Calendar data is not sold, used for advertising, or provided to any
            external service. It is stored securely on our servers and used only to operate
            the features described above.
          </p>
          <p className="mt-3">
            You can disconnect your Google Calendar at any time from your profile settings.
            When you disconnect, we delete your stored Google authentication tokens and stop
            accessing your calendar data.
          </p>
          <p className="mt-3">
            {"Next Game Night's use and transfer of information received from Google APIs adheres to the "}
            {/* DECISION Phase 89.6-46 (ring-privacy-1): shared focus-ring utility plus G1 rounded-sm OVER the browser's own outline plan 13 missed — measured not-house (outline auto 1px), all six census cells (R12, the Google policy link in its sentence) (owner pick O-1 B, 2026-11-22; rule 10). A link inside a sentence takes no side room (the census holds G2 only on a standalone text control), and nothing paints at rest. Changing this is a decision, not a cleanup. */}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-content-accent underline hover:text-content-accent-hover rounded-sm focus:outline-hidden focus-visible:focus-ring"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>
        </section>

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">Emails</Heading>
          <p>
            We may send you emails when your group requests your availability for an upcoming
            game night. You will not receive marketing emails. If you no longer want to receive
            availability reminders, contact us and we will remove you.
          </p>
        </section>

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">SMS notifications</Heading>
          <p>
            SMS notifications are entirely optional. To enable them, you provide your mobile phone
            number, verify it with a one-time code (sent via Twilio Verify), and explicitly toggle
            on the notification types you want to receive in your profile settings. We only send
            SMS messages you have explicitly opted in to.
          </p>
          <p className="mt-3">
            The SMS messages you may receive cover account-related event activity in groups you
            belong to: when an event is created, when an event is updated, when an event is
            cancelled, and as a reminder before an event begins. Message frequency varies based
            on your group&apos;s activity. Message and data rates may apply.
          </p>
          <p className="mt-3">
            You can opt out of SMS at any time by toggling the SMS notification preferences off
            in your profile settings, or by replying <strong>STOP</strong> to any text message
            you receive from us. Reply <strong>HELP</strong> to any message for assistance.
            Opting out of SMS does not affect your ability to use the app or receive notifications
            through other channels.
          </p>
          <p className="mt-3">
            <strong>
              We do not share, sell, rent, or transfer mobile phone numbers or SMS opt-in consent
              information to any third party or affiliate for any purpose. Phone numbers and SMS
              consent data are used solely to deliver the notifications you have requested.
            </strong>
          </p>
          <p className="mt-3">
            We use Twilio as our SMS delivery provider. Twilio receives the phone number and
            message content only as needed to deliver the message, and is bound by their own
            privacy and data handling commitments.
          </p>
        </section>

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">Data storage</Heading>
          <p>
            Your data is stored in a secure PostgreSQL database. We take reasonable steps to
            protect it, but no internet service can guarantee absolute security.
          </p>
        </section>

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">Deleting your data</Heading>
          <p>
            You can delete your account and all associated data at any time by contacting us.
            We will remove your data promptly.
          </p>
        </section>

        <section>
          <Heading level={2} size="heading" className="text-content-primary mb-3">Contact</Heading>
          <p>
            Questions? Reach us through the feedback link in the footer of the app.
          </p>
        </section>

      </div>
    </div>
  );
}
