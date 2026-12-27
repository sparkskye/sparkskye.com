"""Renew preview-generator OAuth credentials without modifying Drive files."""
import argparse
import json
from pathlib import Path
import os
import sys

from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

SCOPE = "https://www.googleapis.com/auth/drive.file"
DEFAULT_INPUT = Path.home() / "sparkskye-preview-authorization.json"
DEFAULT_OUTPUT = Path.home() / "sparkskye-preview-authorization-renewed.json"

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path, default=DEFAULT_INPUT,
                        help="Existing private preview authorization JSON")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT,
                        help="New private authorization JSON (must not already exist)")
    args = parser.parse_args()
    if not args.previous.is_file():
        parser.error("Original authorization file not found: " + str(args.previous))
    if args.output.exists():
        parser.error("Output already exists; choose another path with --output.")
    try:
        previous = json.loads(args.previous.read_text(encoding="utf-8"))
        old = previous["credentials"]
        folder_id = previous["folder_id"]
        if not isinstance(folder_id, str) or not folder_id:
            raise ValueError("Missing folder ID")
        config = {"installed": {
            "client_id": old["client_id"],
            "client_secret": old["client_secret"],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": ["http://localhost"]
        }}
    except (OSError, KeyError, TypeError, ValueError):
        sys.exit("Invalid original authorization file. No credentials changed.")

    print("Sign in with the same Google account used for the original previews.")
    flow = InstalledAppFlow.from_client_config(config, [SCOPE])
    credentials = flow.run_local_server(port=0, access_type="offline", prompt="consent")
    if not credentials.refresh_token:
        sys.exit("Google did not issue a refresh token. No credentials saved.")

    drive = build("drive", "v3", credentials=credentials, cache_discovery=False)
    try:
        folder = drive.files().get(fileId=folder_id,
            fields="id,name,mimeType,trashed,capabilities(canAddChildren)").execute()
        if (folder.get("trashed") or
            folder.get("mimeType") != "application/vnd.google-apps.folder" or
            not folder.get("capabilities", {}).get("canAddChildren")):
            sys.exit("Existing preview folder is not writable. No credentials saved.")
        manifests = []
        token = None
        while True:
            result = drive.files().list(
                q=f"'{folder_id}' in parents and trashed=false and name='manifest.json'",
                fields="nextPageToken,files(id,name,capabilities(canEdit))",
                pageToken=token).execute()
            manifests.extend(result.get("files", []))
            token = result.get("nextPageToken")
            if not token:
                break
        if len(manifests) != 1 or not manifests[0].get("capabilities", {}).get("canEdit"):
            sys.exit("Exactly one editable existing manifest is required. No credentials saved.")
    except Exception:
        sys.exit("Could not verify the existing folder and manifest. Check the Google account and access, then try again.")

    payload = {"credentials": json.loads(credentials.to_json()), "folder_id": folder_id}
    # Create the replacement as a private new file. Do not overwrite the original.
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    fd = os.open(args.output, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        json.dump(payload, output)
    print("Existing preview folder and manifest verified.")
    print("New private authorization file:", args.output)
    print("Replace the PREVIEW_AUTH GitHub Actions secret with the entire file.")
    print("Never commit or share the authorization file.")

if __name__ == "__main__":
    main()
