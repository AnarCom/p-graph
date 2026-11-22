namespace apiserver {
  model Artifact {
    artifactId: string;
    folderId: string | null;
    filename: string;
    contentType: string;
    size: int64;
    createdAt: utcDateTime;
  }
}
