#!/bin/zsh
# The hourly watchdog of a soak (F3 T64 for the 24 h soak, F4 T89 for the 7-day one; spec 5.4).
#
#   zsh scripts/soak/watch-soak.sh <plan profile> <run directory> <app pid>
#
# Parameterized by the plan profile: the hard stop is the profile's duration plus one hour (169 h for
# `soak7`, 25 h for `soak24`), read from scripts/soak/plan.json. Every hour it writes the run's
# `--status` digest to <run>/status-hourly.log, prints the Soak, FAIL and REVIEW lines, creates the
# STOP file on a FAIL line of a stop check (the driver ends the run within a minute, lets running
# actions settle for up to ten minutes and the app quits; an app still up after WATCH_FAIL_WAIT_SECONDS
# is ended, so a wedged driver cannot keep spending), and at the hard stop asks for a graceful end,
# then ends the app. When the app is gone it gives up the
# local-model lock of the data root if the lock still names this run (the app releases it itself on a
# clean end). Runs at background priority: a soak is measured, and so is the Mac it runs on (D2).
#
# A plan with an `endState` section (the soak-style run) stops only on a FAIL of the exact-undo drill
# or E1 blocked (final the moment they fail; the end-state ratios are final only at the end) and at
# the hard stop; the checks below are then reported, not stops. The run's power
# record <run>/pmset-sleep.log starts with a `# pmset-read-at <UTC>` stamp of the last successful read.
#
# Stop checks (spec 5.4; STOP, then D38): calls past deadline; jobs stuck or past twice their
# deadline; any E1 event; swap; P0 wait; the breaker not closed 60 s after a window; helper restarts
# not equal to the kills; remote deadline faults off their bounds; the token budget (the hard cap
# reached, or the projection over the cap past drop step 5); the app gone.
#
# Knobs for a rehearsal: WATCH_INTERVAL_SECONDS (3600), WATCH_GRACE_HOURS (1), WATCH_STOP_WAIT_SECONDS
# (600), WATCH_FAIL_WAIT_SECONDS (1200), WATCH_TERM_WAIT_SECONDS (60), WATCH_REPORT_FLAGS (e.g.
# --count-local-writer), WATCH_PLAN, WATCH_PMSET (the `pmset` that supplies the Sleep lines of
# <run>/pmset-sleep.log), WATCH_PMSET_SECONDS (its time limit, 20), and
# WATCH_KILL_PATTERN (the command-line pattern of this checkout's dev server and its app that the hard
# stop ends beside the pid; empty ends the pid only).
set -u
PROFILE=${1:?plan profile (soak7, soak24, ...)}
RUN=${2:?run directory}
PID=${3:?app pid}
HERE=${0:A:h}
ROOT=${HERE:h:h}
PLAN=${WATCH_PLAN:-$HERE/plan.json}
INTERVAL=${WATCH_INTERVAL_SECONDS:-3600}
GRACE_HOURS=${WATCH_GRACE_HOURS:-1}
STOP_WAIT=${WATCH_STOP_WAIT_SECONDS:-600}
FAIL_WAIT=${WATCH_FAIL_WAIT_SECONDS:-1200}
TERM_WAIT=${WATCH_TERM_WAIT_SECONDS:-60}
FLAGS=${WATCH_REPORT_FLAGS:-}
START=$(date +%s)
# The dev server and the app of this checkout (its node_modules), never another checkout's.
KILL_PATTERN=${WATCH_KILL_PATTERN-"$ROOT/node_modules.*[Ee]lectron"}

# The hard stop in seconds: the profile's duration plus the grace, from the plan.
LIMIT=$(node -e '
  const plan = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const profile = plan.profiles[process.argv[2]];
  if (!profile) { console.error(`no profile ${process.argv[2]} in the plan`); process.exit(1); }
  console.log(Math.round((profile.durationHours + Number(process.argv[3])) * 3600));
' "$PLAN" "$PROFILE" "$GRACE_HOURS") || { print "watch: the plan has no profile $PROFILE"; exit 1; }

# A soak-style plan (an `endState` section) stops only on the FAIL of a check that gates it, and at the
# hard stop: the other checks' FAILs stay in the report as reported, since a STOP would end the run
# early and the plan's own completeness check would turn it red. Other plans stop on the checks below.
ENDSTATE=$(node -e '
  const plan = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  console.log(plan.profiles[process.argv[2]]?.endState ? 1 : 0);
' "$PLAN" "$PROFILE" 2>/dev/null) || ENDSTATE=0
if [[ $ENDSTATE == 1 ]]; then
  STOP_RE="^FAIL Soak-style (exact-undo drill|E1 blocked)"
else
  STOP_RE="^FAIL (Calls past deadline|Jobs|Swap|P0 wait|Breaker|Helper restarts|Remote deadlines|E1 blocked|Tokens)"
fi

RUNNAME=${RUN:t}
# <data root>/f4/soak/<run>, or <checkout>/.cache/f3/soak/<run>: the lock sits two folders above the family.
LOCK=${RUN:h:h:h}/f2/LOCAL_MODEL_BUSY
print "watch: profile $PROFILE, hard stop after $((LIMIT / 3600)) h $(((LIMIT % 3600) / 60)) min, run $RUNNAME"

release_lock() {
  # Only a lock that still names this run (the whole name, at the end of its line) is ours to remove.
  if [[ -f $LOCK ]] && [[ "$(head -n 1 $LOCK 2>/dev/null)" == *" run $RUNNAME" ]]; then
    rm -f $LOCK && print "watch: gave up the local-model lock of $RUNNAME"
  fi
}

end_app() {
  # The app first (the pid), then this checkout's dev server and app by pattern; hard after a wait.
  kill -TERM $PID 2>/dev/null
  [[ -n $KILL_PATTERN ]] && pkill -TERM -f "$KILL_PATTERN" 2>/dev/null
  sleep $TERM_WAIT
  [[ -n $KILL_PATTERN ]] && pkill -KILL -f "$KILL_PATTERN" 2>/dev/null
  kill -KILL $PID 2>/dev/null
}

wait_gone() {
  # Waits up to $1 seconds for the app to quit by itself; true when it did.
  local deadline=$(( $(date +%s) + $1 ))
  while kill -0 $PID 2>/dev/null; do
    (( $(date +%s) >= deadline )) && return 1
    sleep 1
  done
  return 0
}

record_sleep() {
  # The Sleep, Wake and DarkWake lines of `pmset -g log` since the watchdog started, kept beside the
  # run (F6 T195, FU-25): a Sleep line voids the timings after it, and the log rolls over in days.
  # `pmset` runs as a background job under a time limit (macOS has no `timeout`), so a hang cannot
  # stall the hard-stop loop. A pmset that fails or hangs leaves the record as it was, never an empty
  # one that would read "no sleep". Rewritten whole through a temporary file.
  command -v ${WATCH_PMSET:-pmset} >/dev/null 2>&1 || return 0
  mkdir -p $RUN
  local from=$(date -r $START '+%Y-%m-%d %H:%M:%S')
  local raw=$RUN/pmset-sleep.log.raw
  ( ${WATCH_PMSET:-pmset} -g log > $raw 2>/dev/null ) &
  local job=$!
  local ticks=$(( ${WATCH_PMSET_SECONDS:-20} * 10 ))
  while kill -0 $job 2>/dev/null && (( ticks > 0 )); do
    sleep 0.1
    ticks=$(( ticks - 1 ))
  done
  if kill -0 $job 2>/dev/null; then
    pkill -KILL -P $job 2>/dev/null
    kill -KILL $job 2>/dev/null
    rm -f $raw
    print "watch: pmset did not answer in ${WATCH_PMSET_SECONDS:-20} s; the power record is not updated"
    return 0
  fi
  if ! wait $job; then
    rm -f $raw
    print "watch: pmset failed; the power record is not updated"
    return 0
  fi
  # The first line stamps the time of this SUCCESSFUL read: the report requires it to be at or after
  # the run's end, so a record that stopped being kept hours early never reads "no sleep".
  {
    print "# pmset-read-at $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9:]{8} [+-][0-9]{4} (Sleep|Wake|DarkWake)[[:space:]]{2,}' $raw \
      | awk -v from="$from" '($1 " " $2) >= from'
  } > $RUN/pmset-sleep.log.tmp \
    && mv $RUN/pmset-sleep.log.tmp $RUN/pmset-sleep.log
  rm -f $raw
}

cd $ROOT
record_sleep
while kill -0 $PID 2>/dev/null; do
  # Waits the interval in one-second steps and stops waiting the moment the app is gone, so the
  # final power read below happens at the run's end, not up to an interval later.
  waited=0
  while kill -0 $PID 2>/dev/null && (( waited < INTERVAL )); do
    sleep 1
    waited=$(( waited + 1 ))
  done
  record_sleep
  kill -0 $PID 2>/dev/null || break
  out=$(nice -n 19 npm run -s soak:report -- "$RUN" --status ${=FLAGS} 2>&1)
  { print "==== $(date '+%Y-%m-%d %H:%M:%S')"; print -r -- "$out"; } >> $RUN/status-hourly.log
  print -r -- "$out" | grep -E "^(Soak|FAIL|REVIEW)" | sed "s/^/watch $(date '+%H:%M') /"
  if print -r -- "$out" | grep -qE "$STOP_RE"; then
    touch $RUN/STOP
    print "watch: FAIL on a stop check -> STOP file written"
    # The driver ends the run and the app quits; a driver that does not is ended (D38: STOP, then
    # the diagnosis), so a stop check always stops the spending.
    if ! wait_gone $FAIL_WAIT; then
      print "watch: the app did not quit $FAIL_WAIT s after STOP -> it is ended"
      end_app
    fi
    break
  fi
  if (( $(date +%s) - START > LIMIT )); then
    # graceful first (the driver stops on STOP and the app quits), then the app, hard
    print "watch: hard stop reached -> STOP, then the app is ended after $STOP_WAIT s"
    touch $RUN/STOP
    wait_gone $STOP_WAIT || end_app
    break
  fi
done
print "watch: the app is gone at $(date '+%H:%M:%S')"
record_sleep
release_lock
