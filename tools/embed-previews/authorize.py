import json, sys, pathlib
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

if len(sys.argv) != 2:
    raise SystemExit("Usage: python authorize.py path-to-desktop-credentials.json")
flow = InstalledAppFlow.from_client_secrets_file(sys.argv[1], ["https://www.googleapis.com/auth/drive.file"])
credentials = flow.run_local_server(port=0, access_type="offline", prompt="consent")
if not credentials.refresh_token:
    raise SystemExit("No refresh token returned. Revoke the app grant and retry.")
drive = build("drive", "v3", credentials=credentials)
folder = drive.files().create(body={"name":"sparkskye-generated-embed-previews-testing","mimeType":"application/vnd.google-apps.folder"}, fields="id").execute()
drive.permissions().create(fileId=folder["id"],body={"type":"anyone","role":"reader"}).execute()
output = pathlib.Path.home() / "sparkskye-preview-authorization.json"
output.write_text(json.dumps({"credentials":json.loads(credentials.to_json()),"folder_id":folder["id"]}))
try:
    output.chmod(0o600)
except OSError:
    pass
print("Created authorized output folder:", folder["id"])
print("Private authorization file:", output)
print("Move the generated folder into _embed-previews in Google Drive if desired.")
print("Never commit the authorization file.")
