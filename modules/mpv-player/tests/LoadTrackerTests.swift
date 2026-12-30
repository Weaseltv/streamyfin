// Tests for ../ios/LoadTracker.swift. They need a Mac with Swift, but no Xcode
// project, Simulator or mpv. From the repository root:
//
//   swiftc modules/mpv-player/ios/LoadTracker.swift \
//     modules/mpv-player/tests/LoadTrackerTests.swift -o /tmp/load-tracker-tests
//   /tmp/load-tracker-tests
//
// This file is outside ios/ so that it never ends up in the app.
//
// The order of the events below is mpv 0.41's own, recorded while swapping
// streams: `loadfile` is confirmed, the old file ends, the new one starts.
import Foundation

/// The renderer's timer, without the 30 seconds.
private final class Player {
    let loads = LoadTracker()
    private(set) var isTimeoutRunning = false

    @discardableResult
    func on(_ event: LoadTracker.Event) -> LoadTracker.Decision {
        let decision = loads.handle(event)
        switch decision.timeout {
        case .start: isTimeoutRunning = true
        case .stop: isTimeoutRunning = false
        case .keep: break
        }
        return decision
    }

    /// 30 seconds pass in which mpv reports nothing.
    func reportsTimeout() -> Bool {
        guard isTimeoutRunning else { return false }
        isTimeoutRunning = false
        return loads.timeoutExpired()
    }

    /// Asks for a stream, up to the point where mpv confirms it.
    @discardableResult
    func ask(at startPosition: Double = 0) -> Int {
        let load = loads.begin()
        on(.sent(load: load, startPosition: startPosition))
        on(.confirmed(load: load))
        return load
    }

    /// A stream that plays normally.
    @discardableResult
    func play(at startPosition: Double = 0) -> Int {
        let load = ask(at: startPosition)
        on(.fileStarted)
        on(.fileOpened)
        on(.buffering(false))
        on(.pictureShown)
        return load
    }
}

@main
enum LoadTrackerTests {
    static func main() {
        var failed = 0
        var total = 0

        func test(_ name: String, _ body: (Player, (Bool, String) -> Void) -> Void) {
            total += 1
            var problems: [String] = []
            let player = Player()
            // mpv says that it is not paused before the first stream opens.
            player.on(.paused(false))
            body(player) { isRight, problem in
                if !isRight { problems.append(problem) }
            }
            if problems.isEmpty {
                print("pass  \(name)")
            } else {
                failed += 1
                print("FAIL  \(name)")
                problems.forEach { print("        \($0)") }
            }
        }

        // MARK: The timeout

        test("a stream that never opens gives an error") { player, expect in
            player.ask()
            player.on(.fileStarted)
            expect(player.reportsTimeout(), "no error, the spinner stays")
        }

        test("a stream that plays gives no error") { player, expect in
            player.play()
            expect(!player.reportsTimeout(), "error over a playing video")
        }

        test("W018: a stream that opens without a picture gives an error") { player, expect in
            player.ask()
            player.on(.fileStarted)
            player.on(.fileOpened)
            player.on(.buffering(false))
            expect(player.reportsTimeout(), "no error, the screen stays black")
        }

        test("W018: a seek that never gets a picture gives an error") { player, expect in
            player.play()
            player.on(.seekStarted)
            player.on(.buffering(true))
            player.on(.buffering(false))
            expect(player.reportsTimeout(), "no error, the picture stays frozen")
        }

        test("W037: the old stream's end does not stop the new stream's timeout") { player, expect in
            player.play()
            player.ask(at: 600)
            player.on(.fileEnded)
            player.on(.fileStarted)
            expect(player.reportsTimeout(), "no error after a quality change")
        }

        test("W037: nor does a picture the old stream still showed") { player, expect in
            player.play()
            player.on(.seekStarted)
            player.ask(at: 600)
            player.on(.pictureShown)
            player.on(.fileEnded)
            player.on(.fileStarted)
            expect(player.reportsTimeout(), "no error after a quality change")
        }

        test("W037: two quick changes, the first one had already started") { player, expect in
            player.play()
            player.ask()
            let last = player.loads.begin()
            player.on(.sent(load: last, startPosition: 0))
            player.on(.fileEnded)
            player.on(.fileStarted)
            player.on(.confirmed(load: last))
            player.on(.fileEnded)
            player.on(.fileStarted)
            expect(player.reportsTimeout(), "no error for the stream chosen last")
            expect(player.on(.fileOpened).isCurrent, "the stream chosen last is ignored")
        }

        test("a pause is not a stall, and the wait starts over on resume") { player, expect in
            player.ask()
            player.on(.fileStarted)
            player.on(.paused(true))
            expect(!player.reportsTimeout(), "error while paused")
            player.on(.paused(false))
            expect(player.reportsTimeout(), "no error after resuming")
        }

        test("a stream that fails by itself gives no second error") { player, expect in
            player.ask()
            player.on(.fileStarted)
            player.on(.fileEnded)
            expect(!player.reportsTimeout(), "a second error")
        }

        // MARK: Which load something belongs to

        test("the playing stream's own events count") { player, expect in
            let load = player.play()
            expect(player.on(.progressed).isCurrent, "its progress is ignored")
            expect(player.on(.fileEnded).isCurrent, "its end is ignored")
            expect(player.loads.active == load && player.loads.isCurrent(load), "its own news is dropped")
        }

        test("W038: progress and the end of the old episode do not count") { player, expect in
            let old = player.play()
            // The end is on its way to the main thread when the next is asked for.
            player.on(.fileEnded)
            let new = player.ask()
            expect(!player.loads.isCurrent(old), "the old end reaches the new episode")
            expect(player.loads.isCurrent(new), "the new episode's news is dropped")
        }

        test("W038: events that arrive after the change do not count") { player, expect in
            player.play()
            player.ask()
            expect(!player.on(.progressed).isCurrent, "old progress counts")
            expect(!player.on(.fileOpened).isCurrent, "the old file opening counts")
            expect(!player.on(.fileEnded).isCurrent, "the old end counts")
            player.on(.fileStarted)
            expect(player.on(.progressed).isCurrent, "new progress is ignored")
        }

        test("W038: a new episode does not begin at the old one's position") { player, expect in
            player.play()
            player.loads.position = 1400
            // mpv reports the new length before the new position, and the
            // length is passed on together with the last known position.
            player.play(at: 30)
            expect(player.loads.position == 30, "it begins at \(player.loads.position) s instead of 30 s")
        }

        test("W039: a load from before the player stopped is not started any more") { player, expect in
            let load = player.loads.begin()
            player.loads.begin() // stop()
            expect(!player.loads.isCurrent(load), "the abandoned stream starts")
        }

        // MARK: Keeping the phone awake

        test("the next episode is announced as playing after \"Still watching?\"") { player, expect in
            player.play()
            player.on(.fileEnded)
            player.ask()
            player.on(.fileStarted)
            player.on(.fileOpened)
            expect(player.on(.pictureShown).announcePlaying, "the phone goes to sleep during the episode")
        }

        test("a seek, or a stream opened while paused, is not announced") { player, expect in
            player.play()
            player.on(.seekStarted)
            expect(!player.on(.pictureShown).announcePlaying, "announced after a seek")
            player.on(.paused(true))
            player.ask()
            player.on(.fileStarted)
            expect(!player.on(.pictureShown).announcePlaying, "announced while paused")
        }

        print("\n\(total - failed) of \(total) pass")
        exit(failed == 0 ? 0 : 1)
    }
}
