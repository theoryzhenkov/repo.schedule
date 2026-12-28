import { manageUrl } from "./booking";
import type { Config } from "./config";
import { meetingLink } from "./jitsi";
import { signBookingToken, type Booking } from "./token";

/** Call and manage links for a booking; the manage token carries the booking. */
export function linksFor(config: Config, booking: Booking) {
  return {
    callLink:
      config.jitsi && booking.room
        ? meetingLink(config.jitsi, booking.room, new Date(booking.start), new Date(booking.end))
        : undefined,
    manageUrl: config.manage
      ? manageUrl(config.manage, signBookingToken(config.manage.secret, booking))
      : undefined,
  };
}
