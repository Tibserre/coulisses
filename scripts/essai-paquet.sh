#!/bin/zsh
# The test of the built app (ADR 0040, 0041; plan step 11c). Coulisses.app's own service is
# started as its launcher starts it: its Python, its tools, nothing of Homebrew on the PATH,
# the network cut (a macOS sandbox lets it reach 127.0.0.1 only), a throwaway data folder.
# It checks that:
#   - the signature is valid, before and after;
#   - the model shipped inside is accepted by the .app's engine, without network, and has
#     its credits;
#   - the .app's tools need nothing of this Mac, and ffmpeg is LGPL, without network, and
#     reads every format of ADR 0041;
#   - a recording imported in the app is processed to the end by the engine (real models,
#     read from ~/Coulisses/Modèles);
#   - that session is exported in Word and in PDF (ADR 0098), files that are what they say;
#   - the connector's bridge starts, lists its six tools, and is refused while the connector
#     is closed (ADR 0065);
#   - nothing was written into the .app.
# Voices made by `say`; the sample files are made by Homebrew's ffmpeg (test tooling only).
# Nothing is written in ~/Coulisses/Données.
#
# Usage: scripts/essai-paquet.sh [--publication] [chemin/Coulisses.app]
# --publication: an app signed ad hoc fails (scripts/publier.py, ADR 0040).

set -euo pipefail

ROOT=${0:A:h:h}
PUBLICATION=""
if [[ ${1:-} == --publication ]]; then PUBLICATION=1; shift; fi
APP=${1:-$ROOT/dist/Coulisses.app}
APP=${APP:A}
RES=$APP/Contents/Resources
WORK=$(mktemp -d -t coulisses-paquet)
PORT=8798
URL=http://127.0.0.1:$PORT
SERVICE=""

finish() {
  # The app launched at step 5 first: it must not write after its preferences are back.
  if [[ -n $LAUNCHER ]] && kill -0 $LAUNCHER 2>/dev/null; then
    kill -TERM $LAUNCHER 2>/dev/null || true
    wait_end $LAUNCHER 30 || print -u2 "ATTENTION : l'app d'essai ($LAUNCHER) tourne encore."
  fi
  restore_preferences
  if [[ -n $SERVICE ]]; then
    kill -INT $SERVICE 2>/dev/null || true
    wait $SERVICE 2>/dev/null || true
  fi
  print "Journal du service : $WORK/service.log"
}
trap finish EXIT

fail() { print -u2 "ÉCHEC : $*"; exit 1 }
# Step 5 sets aside the published app's preferences (same identifier as an installed
# Coulisses) and puts them back, even when the test fails.
SAVED_PREFERENCES=""
LAUNCHER=""
# Waits for a process to end, at most `seconds`; false if it does not.
wait_end() {
  local pid=$1 seconds=$2
  for _ in $(seq 1 $((seconds * 2))); do
    kill -0 $pid 2>/dev/null || return 0
    sleep 0.5
  done
  return 1
}
# `defaults import` adds to a domain without removing what was written meanwhile: the
# domain is deleted first, then given back what it held, and compared.
restore_preferences() {
  [[ -n $SAVED_PREFERENCES ]] || return 0
  defaults delete $BUNDLE_ID 2>/dev/null || true
  defaults import $BUNDLE_ID $SAVED_PREFERENCES
  defaults export $BUNDLE_ID $WORK/preferences-apres.plist
  SAVED_PREFERENCES=""
  plutil -convert xml1 -o $WORK/avant.xml $WORK/preferences.plist
  plutil -convert xml1 -o $WORK/apres.xml $WORK/preferences-apres.plist
  diff -q $WORK/avant.xml $WORK/apres.xml >/dev/null ||
    { print -u2 "ÉCHEC : les préférences de $BUNDLE_ID n'ont pas pu être remises telles quelles (sauvegarde : $WORK/preferences.plist)"; exit 1 }
}
snapshot() { find $APP -print0 | xargs -0 stat -f '%m %z %p %N' | sort }

[[ -x $RES/python/bin/python3 ]] || fail "$APP n'est pas une Coulisses.app construite"
VERSION=$(plutil -extract CFBundleShortVersionString raw $APP/Contents/Info.plist)
print "Essai de $APP ($VERSION)"

print "1. Signature et contenu…"
codesign --verify --deep --strict $APP || fail "signature invalide"
# Signed by the certificate of construction.toml, the .app and what it runs (ADR 0040).
EXPECTED=$($RES/python/bin/python3 -I -B -c 'import sys, tomllib; print(tomllib.load(open(sys.argv[1], "rb"))["signature"]["identity"])' $ROOT/scripts/construction.toml)
# Read whole before parsing: an early exit would close the pipe (SIGPIPE, then pipefail).
signer() {
  local shown=$(codesign -dvv $1 2>&1)
  print -r -- $shown | awk -F= '/^Authority=/{print $2; exit} /^Signature=adhoc/{print "ad hoc"; exit}'
}
SIGNER=$(signer $APP)
if [[ $SIGNER == "ad hoc" ]]; then
  [[ -z $PUBLICATION ]] || fail "signature ad hoc : une telle app ne se publie pas"
  print "   signature ad hoc : essai seulement, jamais publiée"
else
  [[ $SIGNER == $EXPECTED ]] || fail "signée par « $SIGNER », pas par « $EXPECTED »"
fi
LIBRARIES=(${(f)"$(find $RES/python -name '*.so')"})
(( ${#LIBRARIES} )) || fail "aucune bibliothèque .so dans $RES/python"
for inside in $RES/bin/ffmpeg $RES/bin/uv $RES/python/bin/python3.12 ${LIBRARIES[1,3]}; do
  [[ $(signer $inside) == $SIGNER ]] || fail "${inside#$RES/} n'est pas signé comme l'app ($(signer $inside))"
done
# Sparkle (ADR 0040): signed like the app, never downloading nor installing on its own.
SPARKLE=$APP/Contents/Frameworks/Sparkle.framework
[[ -d $SPARKLE ]] || fail "Sparkle manque dans l'app"
[[ ! -e $SPARKLE/Versions/B/XPCServices ]] || fail "Sparkle garde ses services XPC (inutiles hors bac à sable)"
for part in $SPARKLE $SPARKLE/Versions/B/Autoupdate $SPARKLE/Versions/B/Updater.app; do
  [[ $(signer $part) == $SIGNER ]] || fail "${part#$APP/} n'est pas signé comme l'app"
done
PLIST=$APP/Contents/Info.plist
for key in SUEnableSystemProfiling SUAllowsAutomaticUpdates SUAutomaticallyUpdate; do
  [[ $(plutil -extract $key raw $PLIST 2>/dev/null) == false ]] || fail "$key n'est pas à « non » dans Info.plist"
done
[[ $(plutil -extract SURequireSignedFeed raw $PLIST 2>/dev/null) == true ]] || fail "l'app accepterait un appcast non signé"
FEED=$(plutil -extract SUFeedURL raw $PLIST 2>/dev/null || true)
if [[ -n $FEED ]]; then
  [[ $FEED == https://github.com/* ]] || fail "flux des mises à jour inattendu : $FEED"
  plutil -extract SUPublicEDKey raw $PLIST >/dev/null 2>&1 || fail "un flux sans clé des mises à jour"
  print "   mises à jour : $FEED, sur accord ou sur demande, jamais installées seules"
else
  [[ -z $PUBLICATION ]] || fail "sans flux ni clé de mises à jour, une app ne se publie pas"
  print "   sans clé des mises à jour : cette app ne cherche pas les siennes (essai seulement)"
fi
snapshot > $WORK/avant.txt
for tool in ffmpeg ffprobe uv coulisses-son-ordinateur; do
  [[ -x $RES/bin/$tool ]] || fail "outil absent : $tool"
  foreign=$(otool -L $RES/bin/$tool | tail -n +2 | awk '{print $1}' | grep -vE '^(/usr/lib/|/System/Library/)' || true)
  [[ -z $foreign ]] || fail "$tool dépend de ce Mac : $foreign"
done
# The model shipped inside (engine ADR 0081): the engine of the .app installs it, without
# network, into a throwaway models folder, as a friend's first launch does; and its credits.
SHIPPED=$($RES/python/bin/python3 -I -B -c 'import sys, tomllib; print(tomllib.load(open(sys.argv[1], "rb"))["modele_livre"]["cle"])' $ROOT/scripts/construction.toml)
[[ -d $RES/modeles/$SHIPPED ]] || fail "le modèle livré $SHIPPED manque dans l'app"
[[ -s $RES/licences/$SHIPPED.txt ]] || fail "les crédits de $SHIPPED manquent dans licences/"
mkdir $WORK/modeles-livres
env -i HOME=$HOME COULISSES_MODELS_DIR=$WORK/modeles-livres PYTHONDONTWRITEBYTECODE=1 \
  PATH=$RES/bin:/usr/bin:/bin:/usr/sbin:/sbin sandbox-exec -p '(version 1)(allow default)(deny network*)' \
  $RES/python/bin/python3 -I -B -c \
  "import sys; from pathlib import Path; from coulisses.api import install_bundled; install_bundled(sys.argv[1], Path(sys.argv[2]))" \
  $SHIPPED $RES/modeles/$SHIPPED || fail "le moteur de l'app refuse le modèle livré $SHIPPED"
[[ -d $WORK/modeles-livres/$SHIPPED ]] || fail "install_bundled n'a rien installé pour $SHIPPED"
BUILT_WITH=$($RES/bin/ffmpeg -version)
[[ $BUILT_WITH == *--disable-network* ]] || fail "ffmpeg n'est pas construit sans réseau"
[[ $BUILT_WITH == *--enable-gpl* || $BUILT_WITH == *--enable-nonfree* ]] && fail "ffmpeg n'est pas sous LGPL"
PROTOCOLS=$($RES/bin/ffmpeg -hide_banner -protocols | awk '/Input:/{on=1; next} /Output:/{on=0} on {print $1}' | sort -u | tr '\n' ' ')
[[ $PROTOCOLS == "file pipe " ]] || fail "protocoles en entrée de ffmpeg : $PROTOCOLS"
print "   signature valide ($SIGNER) ; outils autonomes ; ffmpeg LGPL, sans réseau, protocoles : $PROTOCOLS"
print "   $SHIPPED livré : installé sans réseau par le moteur de l'app, crédits joints"
# The computer's sound: the private TCC calls the app reads its permission with (ADR 0077).
TCC=$(swift $ROOT/scripts/verifier-son-ordinateur.swift) || {
  [[ -n $TCC ]] || TCC="la vérification du son de l'ordinateur n'a pas pu tourner (swift absent ?)"
  fail "${TCC#ÉCHEC : }"
}
print "   $TCC"

print "2. Le ffmpeg de l'app lit chaque format…"
say -v Thomas -o $WORK/voix.aiff "Bonjour à tous. On reprend la scène du marché, avec plus d'énergie au début."
typeset -A SAMPLES=(
  wav "-c:a pcm_s16le" aiff "-c:a pcm_s16be" caf "-c:a pcm_s24le" m4a "-c:a aac"
  mov "-c:a aac" mp3 "-c:a libmp3lame" flac "-c:a flac" ogg "-c:a libopus"
  opus "-c:a libopus" webm "-c:a libopus" aac "-c:a aac"
)
for ext in ${(k)SAMPLES}; do
  ffmpeg -loglevel error -y -i $WORK/voix.aiff -ar 48000 ${=SAMPLES[$ext]} $WORK/essai.$ext
  bytes=$($RES/bin/ffmpeg -v error -i $WORK/essai.$ext -ac 1 -ar 16000 -f f32le - | wc -c | tr -d ' ')
  (( bytes > 100000 )) || fail "$ext : le ffmpeg de l'app n'en tire rien ($bytes octets)"
  # Read whole before testing: grep -q would close the pipe early (SIGPIPE, then pipefail).
  probed=$($RES/bin/ffprobe -v error -show_streams -of json $WORK/essai.$ext) || fail "$ext : ffprobe a échoué"
  [[ $probed == *'"codec_type": "audio"'* ]] || fail "$ext : ffprobe n'y voit pas d'audio"
done
# mlx-audio hands raw bytes through a pipe, and reads s16le back.
piped=$(cat $WORK/essai.wav | $RES/bin/ffmpeg -v error -i pipe:0 -ac 1 -ar 16000 -f s16le pipe:1 | wc -c | tr -d ' ')
(( piped > 50000 )) || fail "lecture par un tube : $piped octets"
# And by the app's own import (media.probe), as when a file is chosen: not processed.
for ext in ${(k)SAMPLES}; do
  env -i HOME=$HOME COULISSES_RESSOURCES=$RES PYTHONDONTWRITEBYTECODE=1 \
    PATH=$RES/bin:/usr/bin:/bin:/usr/sbin:/sbin $RES/python/bin/python3 -I -B -c \
    "import sys; from pathlib import Path; from coulisses_app.media import probe; probe(Path(sys.argv[1]))" \
    $WORK/essai.$ext || fail "$ext : refusé par l'import de l'app"
done
print "   lus : ${(ok)SAMPLES} ; par un tube ; et par l'import de l'app"
# ADR 0046: a finished recording is kept in FLAC, by the app's own conversion (its ffmpeg,
# its proof: the samples read back as s24le are those of the WAV). Two different channels,
# so that a swap or a bad decorrelation would show.
typeset -A LAYOUTS=(1 "-ac 1" 2 "-af pan=stereo|c0=c0|c1=-0.5*c0")
for channels in 1 2; do
  ffmpeg -loglevel error -y -i $WORK/voix.aiff -ar 48000 ${=LAYOUTS[$channels]} \
    -c:a pcm_s24le -f s24le $WORK/piste-$channels.raw
  env -i HOME=$HOME COULISSES_RESSOURCES=$RES PYTHONDONTWRITEBYTECODE=1 \
    PATH=$RES/bin:/usr/bin:/bin:/usr/sbin:/sbin $RES/python/bin/python3 -I -B -c '
import sys
from pathlib import Path
from coulisses_app import lossless, wav
raw, channels, target = Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])
samples = raw.read_bytes()
assert len(samples) > 100_000, len(samples)
target.write_bytes(wav.header(48000, channels, len(samples)) + samples)
made = lossless.convert_file(target, wav.pcm_sha256(target))
assert lossless.decoded_pcm_sha256(made.kept) == made.pcm_sha256
' $WORK/piste-$channels.raw $channels $WORK/piste-$channels.wav ||
    fail "FLAC ($channels canaux) : la conversion de l'app n'a pas rendu les mêmes échantillons"
done
print "   FLAC 24 bits, mono et stéréo, par la conversion de l'app : mêmes échantillons"
# ADR 0073: what is heard is served as FLAC in an MP4, by the app's ffmpeg: a FLAC copied
# in, and a WAV encoded in, both read back as the WAV's samples.
heard() { $RES/bin/ffmpeg -loglevel error -y "${@[1,-2]}" -f mp4 -movflags +faststart ${@[-1]} }
samples() { $RES/bin/ffmpeg -loglevel error -i $1 -f s24le -c:a pcm_s24le - | shasum -a 256 }
heard -i $WORK/piste-1.wav -c:a flac -compression_level 5 $WORK/ecoute-wav.m4a ||
  fail "FLAC dans un MP4 : le ffmpeg de l'app ne l'écrit pas depuis un WAV"
$RES/bin/ffmpeg -loglevel error -y -i $WORK/piste-1.wav -c:a flac $WORK/ecoute.flac ||
  fail "FLAC : le ffmpeg de l'app ne l'écrit pas"
heard -i $WORK/ecoute.flac -map 0:a:0 -map_metadata -1 -c:a copy $WORK/ecoute-flac.m4a ||
  fail "FLAC dans un MP4 : le ffmpeg de l'app ne l'écrit pas depuis un FLAC"
# Each read on its own line: a read that fails stops the trial (pipefail), never two empty
# reads found equal.
expected=$(samples $WORK/piste-1.wav)
for made in ecoute-wav ecoute-flac; do
  read_back=$(samples $WORK/$made.m4a)
  [[ $read_back == $expected ]] || fail "FLAC dans un MP4 ($made) : pas les mêmes échantillons"
done
print "   FLAC dans un MP4, depuis un WAV et depuis un FLAC, par le ffmpeg de l'app : mêmes échantillons"

cat > $WORK/reseau.sb <<'PROFILE'
(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(allow network-outbound (remote unix-socket))
PROFILE
if sandbox-exec -f $WORK/reseau.sb curl -s -m 5 -o /dev/null https://www.apple.com; then
  fail "internet répond depuis le bac à sable"
fi

print "3. Le service de l'app démarre, réseau coupé, sans Homebrew…"
# As the launcher starts it (main.swift); env -i: nothing of this shell (PATH, PYTHON…).
(cd $HOME && exec env -i HOME=$HOME TMPDIR=$TMPDIR USER=$USER LANG=fr_FR.UTF-8 \
  PATH=/usr/bin:/bin:/usr/sbin:/sbin COULISSES_RESSOURCES=$RES \
  PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 COULISSES_DATA_DIR=$WORK/donnees \
  sandbox-exec -f $WORK/reseau.sb \
  $RES/python/bin/python3 -I -B -u -m coulisses_app.cli --sans-navigateur --port $PORT \
  > $WORK/service.log 2>&1) &
SERVICE=$!
for _ in {1..120}; do curl -s -m 1 -o /dev/null $URL/api/etat && break; sleep 1; done
ETAT=$(curl -s -m 2 $URL/api/etat) || fail "le service ne répond pas (voir le journal)"
print $ETAT | python3 -c "
import json, sys
s = json.load(sys.stdin)
assert s['app_version'] == '$VERSION', s['app_version']
assert s['data_dir'] == '$WORK/donnees', s['data_dir']
print('   version', s['app_version'], '; moteur', s['engine_version'], '; données temporaires')" ||
  fail "le service ne dit pas ce qu'il faut : $ETAT"

print "4. Import (m4a, comme d'un téléphone) et traitement par le moteur…"
ID=$(curl -s -F fichier=@$WORK/essai.m4a -F non_nommes=1 $URL/api/seances |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])') || fail "import refusé"
STATE=""
for _ in {1..900}; do
  STATE=$(curl -s $URL/api/seances/$ID | python3 -c \
    'import json, sys; s = json.load(sys.stdin)["session"]; print(s["job_state"], s["job_error"] or "")')
  [[ $STATE == done* || $STATE == failed* ]] && break
  sleep 2
done
[[ $STATE == done* ]] || fail "traitement : $STATE"
curl -s $URL/api/seances/$ID/transcript | python3 -c '
import json, sys
view = json.load(sys.stdin)
turns = view["turns"]
assert turns, "aucun tour"
print("   traitée :", len(turns), "tours")' || fail "transcription vide"
# ADR 0098: the Word (macOS's textutil) and the PDF (fpdf2, Pillow's signed .so) of this
# session, written by the app's service into a throwaway export folder.
mkdir $WORK/exports
curl -s -f -m 30 -X PUT -H 'Content-Type: application/json' \
  -d "{\"dossier\": \"$WORK/exports\"}" $URL/api/export >/dev/null || fail "dossier d'export refusé"
for format in docx pdf; do
  made=$(curl -s -m 120 -X POST -H 'Content-Type: application/json' \
    -d "{\"format\": \"$format\", \"contenu\": \"transcript\", \"ou\": \"dossier\"}" \
    $URL/api/seances/$ID/exporter) || fail "export $format : le service ne répond pas"
  file=$(print -r -- $made | python3 -c 'import json, sys; print(json.load(sys.stdin)["fichier"] or "")') ||
    fail "export $format : $made"
  [[ -s $file ]] || fail "export $format : fichier absent ou vide ($made)"
  magic=$(head -c 4 $file)
  [[ $format == docx && $magic == PK* || $format == pdf && $magic == %PDF ]] ||
    fail "export $format : ce n'est pas un fichier $format ($file)"
done
print "   exportée en Word et en PDF dans un dossier temporaire"

print "5. Le pont du connecteur (ADR 0065) : il démarre, liste ses outils, et le connecteur coupé refuse…"
# The .app's bridge, run as the launcher runs it (its Python, env -i, network cut), pointed
# at this test's service: its port is fixed (8765), so the variant is replaced, nothing else.
# The connector is closed by default: every read is refused, in French.
cat > $WORK/pont.jsonl <<'JSONL'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"essai-paquet","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"lister_seances","arguments":{}}}
JSONL
(cd $HOME && exec env -i HOME=$HOME TMPDIR=$TMPDIR USER=$USER LANG=fr_FR.UTF-8 \
  PATH=/usr/bin:/bin:/usr/sbin:/sbin PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 \
  sandbox-exec -f $WORK/reseau.sb \
  $RES/python/bin/python3 -I -B -c "
import coulisses_app.bridge as bridge
bridge.PUBLISHED = bridge.Variant('coulisses', $PORT, 'essai.paquet.introuvable', 'Coulisses')
raise SystemExit(bridge.main([]))" < $WORK/pont.jsonl > $WORK/pont-reponses.jsonl 2> $WORK/pont.log) ||
  fail "le pont s'est arrêté en erreur : $(tail -3 $WORK/pont.log)"
python3 - $WORK/pont-reponses.jsonl <<'PY' || fail "le pont ne répond pas ce qu'il faut : $(head -c 600 $WORK/pont-reponses.jsonl)"
import json, sys
answers = {m.get("id"): m for m in map(json.loads, open(sys.argv[1]))}
assert answers[1]["result"]["serverInfo"]["name"] == "coulisses", answers[1]
tools = sorted(t["name"] for t in answers[2]["result"]["tools"])
assert tools == ["chercher", "lire_resume", "lire_seance", "lire_transcript", "lister_espaces", "lister_seances"], tools
refused = answers[3]["result"]
assert refused["isError"] and "coupé" in refused["content"][0]["text"], refused
print("   outils :", ", ".join(tools), "; connecteur coupé : refusé")
PY

kill -INT $SERVICE; wait $SERVICE 2>/dev/null || true; SERVICE=""

print "6. L'app elle-même, lancée sans accord : rien ne sort du Mac…"
# ADR 0040: Sparkle looks for updates only after consent. The app is launched for real (its
# window opens), on a throwaway data folder, as a friend's app at its second launch, never
# answered: Sparkle asks its question then, and must not look for anything before an answer.
# Its connections are read every 0.2 s for 30 s. If someone at the Mac accepts meanwhile,
# Sparkle rightly looks for updates: the test is then invalid, to run again, not a leak.
# The preferences of this identifier are set aside before, put back after.
BUNDLE_ID=$(plutil -extract CFBundleIdentifier raw $PLIST)
# An installed Coulisses of the same identifier, open now, would share these preferences.
for pid in ${(f)"$(pgrep -f '\.app/Contents/MacOS/' || true)"}; do
  running=$(ps -o comm= -p $pid 2>/dev/null || true)
  bundle=${running%/Contents/MacOS/*}
  [[ -n $running && $bundle != $APP ]] || continue
  if [[ $(plutil -extract CFBundleIdentifier raw "$bundle/Contents/Info.plist" 2>/dev/null) == $BUNDLE_ID ]]; then
    fail "une Coulisses de même identifiant est ouverte ($bundle) : quittez-la, puis relancez l'essai"
  fi
done
defaults export $BUNDLE_ID $WORK/preferences.plist
SAVED_PREFERENCES=$WORK/preferences.plist
defaults delete $BUNDLE_ID 2>/dev/null || true
defaults write $BUNDLE_ID SUHasLaunchedBefore -bool true
print "   une fenêtre Coulisses s'ouvre 30 s et pose une question sur les mises à jour : n'y répondez pas, elle se ferme seule"
{
  open -n --env COULISSES_DATA_DIR=$WORK/donnees-app $APP
  : > $WORK/connexions.txt
  for _ in {1..150}; do  # every 0.2 s: a short request would slip between slower reads
    PIDS=(${(f)"$(pgrep -f "$APP/Contents/" || true)"})
    if (( ${#PIDS} )); then
      lsof -nP -a -i -p ${(j:,:)PIDS} 2>/dev/null | awk 'NR > 1 {print $9}' >> $WORK/connexions.txt || true
    fi
    sleep 0.2
  done
  LAUNCHER=$(pgrep -f "$APP/Contents/MacOS/" || true)
  [[ -n $LAUNCHER ]] || fail "l'app ne s'est pas lancée"
  # Stopped by hand: AppleScript would also quit an installed Coulisses of the same identifier.
  APP_SERVICE=$(pgrep -P $LAUNCHER -f coulisses_app.cli || true)
  kill -TERM $LAUNCHER
  if [[ -n $APP_SERVICE ]]; then
    kill -INT $APP_SERVICE
    wait_end $APP_SERVICE 60 || fail "le service de l'app d'essai ne s'arrête pas ($APP_SERVICE)"
  fi
  # Nothing written after the put back.
  wait_end $LAUNCHER 30 || fail "l'app d'essai ne s'arrête pas ($LAUNCHER)"
  LAUNCHER=""
  # Sparkle's question answered « yes » at the Mac: it then rightly looked for updates.
  if [[ $(defaults read $BUNDLE_ID SUEnableAutomaticChecks 2>/dev/null || true) == 1 ]]; then
    fail "essai invalide : la recherche automatique a été acceptée dans la fenêtre pendant l'essai ; relancez-le sans y répondre"
  fi
  OUTSIDE=$(awk -F'->' 'NF > 1 {sub(/:[0-9]+$/, "", $2); print $2}' $WORK/connexions.txt |
    grep -vE '^(127\.0\.0\.1|\[::1\]|localhost)$' | sort -u || true)
  [[ -z $OUTSIDE ]] || fail "l'app s'est connectée hors du Mac sans accord : $OUTSIDE"
}
restore_preferences
print "   aucune connexion hors de 127.0.0.1 en 30 s, au deuxième lancement, sans réponse à Sparkle ; préférences de l'app remises telles quelles"

print "7. Rien d'écrit dans l'app…"
snapshot > $WORK/apres.txt
diff $WORK/avant.txt $WORK/apres.txt > $WORK/ecrit.txt || fail "l'app a changé pendant l'essai : $(head -5 $WORK/ecrit.txt)"
codesign --verify --deep --strict $APP || fail "signature invalide après l'essai"
if grep -iE "ConnectionError|Name or service not known|nodename nor servname|Errno 1\]" $WORK/service.log; then
  fail "le service a tenté de sortir (voir le journal)"
fi
print "RÉUSSI : $APP lit, traite, sans réseau ni Homebrew, et reste telle quelle."
