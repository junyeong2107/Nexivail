-- 신규 로컬 인스턴스에서 관리자만 한 번 실행한다.
-- MySQL이 각 계정의 비밀번호를 생성한다. 출력은 별도의 비밀 저장소에 보관한다.
CREATE USER 'nexivail_dev_migrate'@'localhost' IDENTIFIED BY RANDOM PASSWORD;
CREATE USER 'nexivail_dev_app'@'localhost' IDENTIFIED BY RANDOM PASSWORD;
CREATE USER 'nexivail_test_migrate'@'localhost' IDENTIFIED BY RANDOM PASSWORD;
CREATE USER 'nexivail_test_app'@'localhost' IDENTIFIED BY RANDOM PASSWORD;

GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
    ON nexivail_dev.* TO 'nexivail_dev_migrate'@'localhost';
GRANT SELECT ON nexivail_dev.* TO 'nexivail_dev_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
    ON nexivail_test.* TO 'nexivail_test_migrate'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON nexivail_test.* TO 'nexivail_test_app'@'localhost';
