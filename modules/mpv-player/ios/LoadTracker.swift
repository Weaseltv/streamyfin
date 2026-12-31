import Foundation

/// The decisions about streams that need neither UIKit nor mpv, kept apart so
/// they can be tested on their own (`../tests/LoadTrackerTests.swift`): which
/// load something belongs to, and when the "no picture" timeout runs.
///
/// One mpv handle plays every stream of a session, so the last events of the
/// stream being replaced arrive after its replacement was asked for. A load
/// gets its number on the main thread the moment it is asked for; whatever
/// belongs to an older number is out of date.
///
/// Used from the main thread and the mpv queue, hence the lock.
final class LoadTracker: @unchecked Sendable {
    /// What the mpv queue has done or been told.
    enum Event {
        /// `loadfile` was sent to mpv.
        case sent(load: Int, startPosition: Double)
        /// mpv's reply to that `loadfile`.
        case confirmed(load: Int)
        case fileStarted
        case fileOpened
        case seekStarted
        case buffering(Bool)
        case progressed
        /// The picture runs (again): after opening a stream or after a seek.
        case pictureShown
        case fileEnded
        case paused(Bool)
    }

    enum Timeout {
        case start, stop, keep
    }

    struct Decision {
        /// False when the event is about a stream that has been replaced.
        var isCurrent = true
        var timeout = Timeout.keep
        /// The screen has to be told that it is playing, although mpv's pause
        /// state did not change.
        var announcePlaying = false
    }

    private let lock = NSLock()
    private var latest = 0
    private var sent = 0
    private var confirmed = 0
    /// The load whose file mpv's events are about.
    private var playing = 0
    private var isWaitingForPicture = false
    private var isBuffering = false
    private var hasShownPicture = false
    private var isPaused = true
    private var lastPosition = 0.0

    /// The load the mpv queue is working on.
    var active: Int { lock.withLock { sent } }

    /// The load asked for last.
    var current: Int { lock.withLock { latest } }

    /// Where the stream is, starting with where it was asked to start.
    var position: Double {
        get { lock.withLock { lastPosition } }
        set { lock.withLock { lastPosition = newValue } }
    }

    /// Numbers a new load. Everything that belongs to an older one is out of
    /// date from here on, also when no new stream follows (the player stops).
    @discardableResult
    func begin() -> Int {
        lock.withLock {
            latest += 1
            return latest
        }
    }

    func isCurrent(_ load: Int) -> Bool {
        lock.withLock { load == latest }
    }

    func handle(_ event: Event) -> Decision {
        lock.withLock {
            // About the player or about a new load, not about the file playing.
            switch event {
            case .sent(let load, let startPosition):
                sent = load
                isWaitingForPicture = true
                isBuffering = false
                hasShownPicture = false
                lastPosition = startPosition
                return Decision(timeout: .start)
            case .confirmed(let load):
                confirmed = load
                return Decision()
            case .fileStarted:
                // mpv confirms a `loadfile` before it starts the file, while
                // the end of the previous file usually comes in between.
                playing = confirmed
                return Decision()
            case .paused(let paused):
                // A user pause is not a stall; the wait starts over on resume.
                isPaused = paused
                if paused { return Decision(timeout: .stop) }
                return Decision(timeout: isWaitingForPicture || isBuffering ? .start : .keep)
            default:
                break
            }

            guard playing == latest else { return Decision(isCurrent: false) }

            switch event {
            case .seekStarted:
                isWaitingForPicture = true
                return Decision(timeout: .start)
            case .buffering(let buffering):
                // Not buffering is not a picture: a stream can open and then
                // never deliver a frame.
                isBuffering = buffering
                return Decision()
            case .pictureShown:
                // "Still watching?" and an error put the screen in its paused
                // state by hand. mpv never paused, so it has no change to
                // report when the next stream plays.
                let announce = !hasShownPicture && !isPaused
                hasShownPicture = true
                isWaitingForPicture = false
                return Decision(timeout: .stop, announcePlaying: announce)
            case .fileEnded:
                isWaitingForPicture = false
                isBuffering = false
                return Decision(timeout: .stop)
            default:
                return Decision()
            }
        }
    }

    /// The timeout ran out. True when there is still no picture.
    func timeoutExpired() -> Bool {
        lock.withLock {
            defer { isWaitingForPicture = false }
            return isWaitingForPicture || isBuffering
        }
    }
}
