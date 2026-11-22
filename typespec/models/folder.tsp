namespace apiserver {
  model Folder {
    folderId: string;
    parentId: string | null;
    name: string;
    createdAt: utcDateTime;
  }
}
